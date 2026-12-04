import * as THREE from 'three'
import { CELESTIAL_EMITTER_LAYER, CELESTIAL_OCCLUDER_LAYER } from './layers.js'

/*
 * The system's own draw: the sky scene, then a glow of its air.
 *
 * Only deliberate emitters (atmosphere limbs, on CELESTIAL_EMITTER_LAYER) are
 * drawn again into a small half-float buffer, behind black occluders (planet,
 * moons) so bodies still hide them. Light above 1.0 there spreads through a
 * dual-filter mip chain and is added to the picture. The buffer is flagged
 * like the canvas, so emitters reuse their canvas programs. Render targets
 * and the low quality tier skip the glow.
 *
 * On high-density screens the sky itself draws below native density into a
 * buffer of the same kind as its destination, then stretches into it:
 * canvas-flagged display colour for the canvas, linear for render targets.
 * Programs, colours and point-sprite sizes match the full-size draw.
 * Orthographic zoom temporarily reduces the density until the first still frame.
 *
 * On the canvas the reduced sky also refreshes one half per frame (left, then
 * right) into a history buffer: the planet only drifts slowly, so the stretch
 * shifts the older half by the planet's screen motion since it was drawn.
 * Zoom or rotation changes, resizes, frame gaps and render targets redraw it
 * whole.
 */
const LEVELS = 6
const THRESHOLD = 1.0
const KNEE = 0.45
const STRENGTH = 0.55
/** The emitter buffer's size relative to the sky's drawing size. */
const SOURCE_SCALE = 0.5

const vertexShader = /* glsl */ `varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`

const downsampleShader = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uTexel;
uniform float uPrefilter;
varying vec2 vUv;
vec3 knee(vec3 c) {
  // Soft-knee threshold: only light well above white spreads, without a hard edge.
  float peak=max(c.r,max(c.g,c.b));
  float soft=clamp(peak-${(THRESHOLD - KNEE).toFixed(3)},0.0,${(2 * KNEE).toFixed(3)});
  soft=soft*soft/${(4 * KNEE).toFixed(3)};
  return c*max(soft,peak-${THRESHOLD.toFixed(3)})/max(peak,1e-4);
}
vec3 tap(vec2 uv){ vec3 c=texture2D(uInput,uv).rgb; return uPrefilter>0.5?knee(min(c,vec3(64.0))):c; }
void main() {
  vec2 o=uTexel*0.5;
  vec3 c=tap(vUv)*4.0+tap(vUv+vec2(-o.x,-o.y))+tap(vUv+vec2(o.x,-o.y))+tap(vUv+vec2(-o.x,o.y))+tap(vUv+o);
  gl_FragColor=vec4(c/8.0,1.0);
}`

const upsampleShader = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 o=uTexel;
  vec3 c=texture2D(uInput,vUv+vec2(-o.x*2.0,0.0)).rgb+texture2D(uInput,vUv+vec2(o.x*2.0,0.0)).rgb
    +texture2D(uInput,vUv+vec2(0.0,-o.y*2.0)).rgb+texture2D(uInput,vUv+vec2(0.0,o.y*2.0)).rgb
    +(texture2D(uInput,vUv+vec2(-o.x,o.y)).rgb+texture2D(uInput,vUv+o).rgb
     +texture2D(uInput,vUv+vec2(o.x,-o.y)).rgb+texture2D(uInput,vUv-o).rgb)*2.0;
  gl_FragColor=vec4(c/12.0,1.0);
}`

// Stretches a reduced-density sky into its destination with a light, clamped
// sharpen that restores the detail the stretch softens without haloing stars;
// with glow, it also adds the glow so the full-size target is written once.
const SHARPEN = 0.45
const copyShader = /* glsl */ `
uniform sampler2D uInput, uGlow;
uniform vec2 uTexel, uStaleOffset;
uniform float uStrength, uStale;
varying vec2 vUv;
void main() {
  // The older half (uStale 0: left, 1: right) is shifted by the planet's motion since.
  float stale=uStale<0.0?0.0:uStale<0.5?step(vUv.x,0.5):step(0.5,vUv.x);
  vec2 uv=vUv-stale*uStaleOffset;
  vec4 sky=texture2D(uInput,uv);
  vec3 a=texture2D(uInput,uv+vec2(uTexel.x,0.0)).rgb,b=texture2D(uInput,uv-vec2(uTexel.x,0.0)).rgb;
  vec3 c=texture2D(uInput,uv+vec2(0.0,uTexel.y)).rgb,d=texture2D(uInput,uv-vec2(0.0,uTexel.y)).rgb;
  vec3 low=min(sky.rgb,min(min(a,b),min(c,d))),high=max(sky.rgb,max(max(a,b),max(c,d)));
  sky.rgb=clamp(sky.rgb+(sky.rgb*4.0-a-b-c-d)*${(SHARPEN / 4).toFixed(4)},low,high);
  if(uStrength>0.0) sky.rgb+=texture2D(uGlow,vUv).rgb*uStrength;
  gl_FragColor=sky;
}`

const plainCopyShader = /* glsl */ `
uniform sampler2D uInput;
varying vec2 vUv;
void main() { gl_FragColor=texture2D(uInput,vUv); }`

const compositeShader = /* glsl */ `
uniform sampler2D uGlow;
uniform float uStrength;
varying vec2 vUv;
void main() {
  // Added to the display-encoded canvas; the canvas clamps the sum.
  gl_FragColor=vec4(texture2D(uGlow,vUv).rgb*uStrength,1.0);
}`

export type CelestialGlow = ReturnType<typeof createCelestialGlow>

/** What the compositor asks its host each frame. */
export type GlowOptions = {
  /** Whether the bloom pass runs; hosts usually turn it off on their cheapest tier. */
  bloom: () => boolean
  /** The sky's size relative to the drawing buffer, at most 1. */
  skyScale: () => number
}

/**
 * Draws a sky scene at reduced density and adds a bloom of the objects on the
 * emitter layer, hidden behind those on the occluder layer.
 */
export function createCelestialGlow(renderer: THREE.WebGLRenderer, options: GlowOptions) {
  const supported = renderer.extensions.has('EXT_color_buffer_float')
  const hdr = {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  } as const
  let source: THREE.WebGLRenderTarget | undefined
  const mips: THREE.WebGLRenderTarget[] = []
  const quadScene = new THREE.Scene(),
    // A real projection camera: a reversed depth buffer has the renderer update its projection.
    quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    geometry = new THREE.PlaneGeometry(2, 2)
  const material = (
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform>,
    extra: Partial<THREE.ShaderMaterialParameters> = {},
  ) =>
    new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...extra })
  const down = material(downsampleShader, { uInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uPrefilter: { value: 0 } })
  const additive = { blending: THREE.AdditiveBlending, transparent: true }
  const up = material(upsampleShader, { uInput: { value: null }, uTexel: { value: new THREE.Vector2() } }, additive)
  const composite = material(compositeShader, { uGlow: { value: null }, uStrength: { value: STRENGTH } }, additive)
  const copy = material(
    copyShader,
    {
      uInput: { value: null },
      uGlow: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uStrength: { value: 0 },
      uStale: { value: -1 },
      uStaleOffset: { value: new THREE.Vector2() },
    },
    { blending: THREE.NoBlending },
  )
  const plainCopy = material(plainCopyShader, { uInput: { value: null } }, { blending: THREE.NoBlending })
  let canvasSky: THREE.WebGLRenderTarget | undefined, targetSky: THREE.WebGLRenderTarget | undefined
  // The canvas sky's history and the state of its alternating half refresh.
  let skyHistory: THREE.WebGLRenderTarget | undefined
  const refresh = {
    valid: false,
    frame: 0,
    time: 0,
    anchor: undefined as THREE.Object3D | undefined,
    anchors: [new THREE.Vector2(), new THREE.Vector2()],
    projection: new THREE.Matrix4(),
    rotation: new THREE.Quaternion(),
    surfaceRotation: new THREE.Quaternion(),
    sunlight: new THREE.Vector3(),
  }
  const anchorNow = new THREE.Vector2(),
    anchorPoint = new THREE.Vector3(),
    rotationNow = new THREE.Quaternion(),
    surfaceRotationNow = new THREE.Quaternion(),
    sunlightNow = new THREE.Vector3(),
    surfaceScale = new THREE.Vector3()
  const occluder = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false })
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false })
  const clearColour = new THREE.Color()
  const quad = new THREE.Mesh(geometry, down)
  quad.frustumCulled = false
  quadScene.add(quad)
  const size = new THREE.Vector2()
  let disposed = false

  function release() {
    source?.dispose()
    source = undefined
    canvasSky?.dispose()
    canvasSky = undefined
    targetSky?.dispose()
    targetSky = undefined
    skyHistory?.dispose()
    skyHistory = undefined
    refresh.valid = false
    mips.splice(0).forEach(target => target.dispose())
  }
  function ensureTargets(width: number, height: number, skyScale: number) {
    const scale = SOURCE_SCALE * skyScale
    if (!source) {
      source = new THREE.WebGLRenderTarget(1, 1, { ...hdr, colorSpace: THREE.SRGBColorSpace, depthBuffer: true })
      // Three applies canvas output (tone mapping, sRGB encoding) only to the
      // canvas and XR targets. Marking this buffer makes every emitter use its
      // warmed canvas program and produce exactly its canvas colour.
      ;(source as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
    }
    // Point sprites keep their on-screen size in the smaller buffer; the glow
    // is a blur, so it follows the sky's reduced density too.
    source.texture.userData.pointScale = scale
    source.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    for (let level = 0; level < LEVELS; level++) {
      mips[level] ??= new THREE.WebGLRenderTarget(1, 1, hdr)
      mips[level].setSize(Math.max(1, source.width >> (level + 1)), Math.max(1, source.height >> (level + 1)))
    }
  }
  function skyBuffer(destination: THREE.WebGLRenderTarget | null, scale: number) {
    let buffer = destination === null ? canvasSky : targetSky
    if (!buffer) {
      if (destination === null) {
        // Multisampled like the canvas, so limbs and coastlines stay smooth.
        buffer = canvasSky = new THREE.WebGLRenderTarget(1, 1, { ...hdr, colorSpace: THREE.SRGBColorSpace, depthBuffer: true, samples: 4 })
        // Canvas output (tone mapping, sRGB encoding) and canvas programs, as
        // for the glow source; half float stores the display colour exactly.
        ;(buffer as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
      } else {
        buffer = targetSky = new THREE.WebGLRenderTarget(1, 1, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: true,
          stencilBuffer: false,
          samples: 4,
        })
      }
    }
    if (destination) buffer.texture.colorSpace = destination.texture.colorSpace
    // Point sprites keep their on-screen size in the smaller buffer.
    buffer.texture.userData.pointScale = scale
    const width = destination ? destination.width : renderer.getDrawingBufferSize(size).x
    const height = destination ? destination.height : size.y
    buffer.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    return buffer
  }
  type ReducedSky = { buffer: THREE.WebGLRenderTarget; sharp: THREE.Object3D[]; stale: number; offset: THREE.Vector2 }
  const noOffset = new THREE.Vector2()
  /** Copies the given columns (all when width is undefined) of `from` into `to`. */
  function copyColumns(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x = 0, width?: number) {
    quad.material = plainCopy
    plainCopy.uniforms.uInput.value = from.texture
    to.scissor.set(x, 0, width ?? to.width, to.height)
    to.scissorTest = width !== undefined
    renderer.setRenderTarget(to)
    renderer.render(quadScene, quadCamera)
    to.scissorTest = false
  }
  /**
   * Draws the sky into `destination`, or at reduced density into a buffer that
   * the caller finishes with `finishSky`. `sharp` objects (pinpoint stars) are
   * in no scene: they are drawn at full density behind the sky's bodies.
   */
  function drawSky(
    sky: THREE.Scene,
    camera: THREE.Camera,
    destination: THREE.WebGLRenderTarget | null,
    sharp: THREE.Object3D[],
  ): ReducedSky | undefined {
    const projection = camera.projectionMatrix.elements,
      previous = refresh.projection.elements,
      ratio = projection[0] / previous[0]
    // Reduce fill only during orthographic zoom. A still frame immediately uses
    // the original density; resizing the history forces its complete redraw.
    const movingZoom =
      destination === null &&
      refresh.valid &&
      camera instanceof THREE.OrthographicCamera &&
      ratio !== 1 &&
      Math.abs(projection[5] / previous[5] - ratio) < 1e-10 &&
      projection.every((value, i) => i === 0 || i === 5 || value === previous[i])
    const scale = supported && !disposed ? options.skyScale() * (movingZoom ? 5 / 6 : 1) : 1
    if (scale > 0.999) {
      renderer.setRenderTarget(destination)
      renderer.render(sky, camera)
      // The sky's depth is still bound, so its bodies hide the stars behind them.
      renderer.autoClear = false
      for (const object of sharp) renderer.render(object, camera)
      renderer.autoClear = true
      return undefined
    }
    let anchor: THREE.Object3D | undefined
    sky.traverseVisible(object => {
      // The planet's surface carries the parallax the stale half follows.
      if (!anchor && (object.name === 'solid-planet' || object.name === 'gas-planet')) anchor = object
    })
    const buffer = skyBuffer(destination, scale)
    let half = -1
    if (destination === null) {
      if (!skyHistory) skyHistory = new THREE.WebGLRenderTarget(1, 1, { ...hdr, colorSpace: THREE.SRGBColorSpace })
      if (skyHistory.width !== buffer.width || skyHistory.height !== buffer.height) {
        skyHistory.setSize(buffer.width, buffer.height)
        refresh.valid = false
      }
      if (anchor)
        anchorNow
          .set(...(anchor.getWorldPosition(anchorPoint).project(camera).toArray().slice(0, 2) as [number, number]))
          .multiplyScalar(0.5)
          .addScalar(0.5)
      else anchorNow.set(0.5, 0.5)
      camera.getWorldQuaternion(rotationNow)
      const now = performance.now(),
        last = refresh.anchors[(refresh.frame + 1) & 1]
      // A stale half is safe only while surface features and the terminator
      // move less than a quarter of a destination pixel. Ordinary spin fits;
      // inspect drags and accelerated clocks must refresh both halves together.
      let appearancePixels = 0
      if (anchor instanceof THREE.Mesh && anchor.geometry instanceof THREE.SphereGeometry) {
        anchor.getWorldQuaternion(surfaceRotationNow)
        const radius =
          (anchor.geometry.parameters.radius *
            anchor.getWorldScale(surfaceScale).x *
            Math.abs(camera.projectionMatrix.elements[5]) *
            size.y) /
          2
        const material = anchor.material
        const sun = material instanceof THREE.ShaderMaterial ? material.uniforms.uSun?.value : undefined
        if (sun instanceof THREE.Vector3) sunlightNow.copy(sun).applyQuaternion(surfaceRotationNow).normalize()
        else sunlightNow.copy(refresh.sunlight)
        appearancePixels = radius * Math.max(surfaceRotationNow.angleTo(refresh.surfaceRotation), sunlightNow.angleTo(refresh.sunlight))
      }
      const whole =
        !refresh.valid ||
        anchor !== refresh.anchor ||
        appearancePixels > 0.25 ||
        now - refresh.time > 100 ||
        !camera.projectionMatrix.equals(refresh.projection) ||
        rotationNow.angleTo(refresh.rotation) > 1e-6 ||
        anchorNow.distanceTo(last) > 0.01
      half = whole ? -1 : refresh.frame & 1
      if (half >= 0) {
        const split = Math.floor(buffer.width / 2)
        buffer.scissor.set(half ? split : 0, 0, half ? buffer.width - split : split, buffer.height)
        buffer.scissorTest = true
      }
      refresh.valid = true
      refresh.anchor = anchor
      refresh.time = now
      refresh.frame++
      refresh.projection.copy(camera.projectionMatrix)
      refresh.rotation.copy(rotationNow)
      refresh.surfaceRotation.copy(surfaceRotationNow)
      refresh.sunlight.copy(sunlightNow)
      if (half < 0) refresh.anchors.forEach(stored => stored.copy(anchorNow))
      else refresh.anchors[half].copy(anchorNow)
    }
    try {
      renderer.setRenderTarget(buffer)
      renderer.render(sky, camera)
    } finally {
      buffer.scissorTest = false
    }
    if (destination !== null || !skyHistory) return { buffer, sharp, stale: -1, offset: noOffset }
    // Three discards a multisampled buffer's samples after resolving it, so the
    // fresh columns are kept in the history buffer that the stretch reads.
    if (half < 0) copyColumns(buffer, skyHistory)
    else copyColumns(buffer, skyHistory, buffer.scissor.x, buffer.scissor.z)
    const stale = half < 0 ? -1 : 1 - half
    return { buffer: skyHistory, sharp, stale, offset: stale < 0 ? noOffset : anchorNow.clone().sub(refresh.anchors[stale]) }
  }
  /** Stretches the reduced sky (adding glow if given), then draws its sharp objects over it. */
  function finishSky(
    sky: THREE.Scene,
    camera: THREE.Camera,
    reduced: ReducedSky,
    destination: THREE.WebGLRenderTarget | null,
    glow?: THREE.Texture,
  ) {
    quad.material = copy
    copy.uniforms.uInput.value = reduced.buffer.texture
    copy.uniforms.uTexel.value.set(1 / reduced.buffer.width, 1 / reduced.buffer.height)
    copy.uniforms.uGlow.value = glow ?? null
    copy.uniforms.uStrength.value = glow ? STRENGTH : 0
    copy.uniforms.uStale.value = reduced.stale
    copy.uniforms.uStaleOffset.value.copy(reduced.offset)
    renderer.setRenderTarget(destination)
    renderer.render(quadScene, quadCamera)
    if (!reduced.sharp.length) return
    // Planets and moons hide the stars behind them through full-size depth.
    const autoClear = renderer.autoClear,
      layers = camera.layers.mask
    const background = sky.background,
      override = sky.overrideMaterial
    try {
      renderer.autoClear = false
      renderer.clearDepth()
      sky.background = null
      camera.layers.set(CELESTIAL_OCCLUDER_LAYER)
      sky.overrideMaterial = depthOnly
      renderer.render(sky, camera)
      sky.overrideMaterial = override
      camera.layers.mask = layers
      for (const object of reduced.sharp) renderer.render(object, camera)
    } finally {
      renderer.autoClear = autoClear
      camera.layers.mask = layers
      sky.background = background
      sky.overrideMaterial = override
    }
  }
  function pass(target: THREE.WebGLRenderTarget, shader: THREE.ShaderMaterial, input: THREE.WebGLRenderTarget, clear: boolean) {
    quad.material = shader
    shader.uniforms.uInput.value = input.texture
    shader.uniforms.uTexel.value.set(1 / input.width, 1 / input.height)
    renderer.setRenderTarget(target)
    if (clear) renderer.clear(true, false, false)
    renderer.render(quadScene, quadCamera)
  }

  return {
    /**
     * Draw the sky into `destination` (null = canvas, with glow), leaving that target bound.
     * `sharp` objects are drawn behind it at full density.
     */
    render(sky: THREE.Scene, camera: THREE.Camera, destination: THREE.WebGLRenderTarget | null, sharp: THREE.Object3D[] = []) {
      const enabled = destination === null && supported && !disposed && options.bloom()
      const autoClear = renderer.autoClear
      if (!enabled) {
        renderer.autoClear = true
        const reduced = drawSky(sky, camera, destination, sharp)
        if (reduced) finishSky(sky, camera, reduced, destination)
        renderer.autoClear = autoClear
        renderer.setRenderTarget(destination)
        return
      }
      renderer.autoClear = true
      const reduced = drawSky(sky, camera, destination, sharp)
      renderer.getDrawingBufferSize(size)
      ensureTargets(size.x, size.y, options.skyScale())
      const layers = camera.layers.mask,
        background = sky.background,
        override = sky.overrideMaterial
      const clearAlpha = renderer.getClearAlpha()
      renderer.getClearColor(clearColour)
      try {
        renderer.autoClear = false
        sky.background = null
        renderer.setRenderTarget(source!)
        renderer.setClearColor(0x000000, 1)
        renderer.clear(true, true, false)
        camera.layers.set(CELESTIAL_OCCLUDER_LAYER)
        sky.overrideMaterial = occluder
        renderer.render(sky, camera)
        camera.layers.set(CELESTIAL_EMITTER_LAYER)
        sky.overrideMaterial = null
        renderer.render(sky, camera)
        // The mip passes clear to the same black; restore everything in finally.
        down.uniforms.uPrefilter.value = 1
        pass(mips[0], down, source!, true)
        down.uniforms.uPrefilter.value = 0
        for (let level = 1; level < LEVELS; level++) pass(mips[level], down, mips[level - 1], true)
        // Accumulate each coarser level into the next finer one.
        for (let level = LEVELS - 1; level > 0; level--) pass(mips[level - 1], up, mips[level], false)
        if (reduced) {
          camera.layers.mask = layers
          sky.background = background
          sky.overrideMaterial = override
          finishSky(sky, camera, reduced, destination, mips[0].texture)
        } else {
          quad.material = composite
          composite.uniforms.uGlow.value = mips[0].texture
          renderer.setRenderTarget(destination)
          renderer.render(quadScene, quadCamera)
        }
      } finally {
        camera.layers.mask = layers
        sky.background = background
        sky.overrideMaterial = override
        renderer.setClearColor(clearColour, clearAlpha)
        renderer.autoClear = autoClear
        renderer.setRenderTarget(destination)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      release()
      geometry.dispose()
      down.dispose()
      up.dispose()
      composite.dispose()
      copy.dispose()
      plainCopy.dispose()
      occluder.dispose()
      depthOnly.dispose()
    },
  }
}
