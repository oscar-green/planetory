import * as THREE from 'three'
import { CELESTIAL_EMITTER_LAYER, CELESTIAL_OCCLUDER_LAYER } from './layers.js'
import { planetFeature } from './surface/features.js'
import { footprint } from './surface/footprint.js'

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
 * On the canvas the reduced sky is drawn whole each frame with a sub-pixel
 * jitter and resolved into a native-size history (temporal super-resolution,
 * see resolveShader), so a still or slowly turning planet builds up a
 * native-resolution picture at about the reduced cost. While it runs, the
 * surface and air shaders filter for native pixels (footprint.ts). With
 * `planetOff=temporal` the canvas instead refreshes one half of the reduced
 * sky per frame (left, then right) and shifts the older half by the planet's
 * screen motion. Render targets and a host's own scene use neither.
 */
const LEVELS = 6
const THRESHOLD = 1.0
const KNEE = 0.45
const STRENGTH = 0.55
/** The emitter buffer's size relative to the sky's drawing size. */
const SOURCE_SCALE = 0.5

const halton = (index: number, base: number) => {
  let fraction = 1,
    result = 0
  for (; index > 0; index = Math.floor(index / base)) result += (fraction /= base) * (index % base)
  return result
}
/** Sub-pixel jitter of the reduced sky, in its own pixels: a Halton (2, 3) cycle. */
const JITTER = Array.from({ length: 16 }, (_, i) => new THREE.Vector2(halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5))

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

// Temporal super-resolution. The reduced sky is drawn each frame with a
// sub-pixel jitter; this pass, at the destination's size, blends each
// destination pixel's nearby jittered samples into a history reprojected
// analytically: points on the planet's sphere turn with it and are projected
// with the previous camera, everything else follows the planet's screen
// position and size. History is clamped to the current neighbourhood, so what
// changes on purpose (lightning, glint, clouds) does not trail.
const HISTORY_WEIGHT = 6
// A stopped clock changes nothing but lightning: history may run longer.
const STILL_WEIGHT = 24
const resolveShader = /* glsl */ `
uniform sampler2D uCurrent, uHistory;
uniform vec2 uJitter;
uniform float uHistoryValid, uStability, uStill, uFrame;
uniform mat4 uInverseViewProjection, uPreviousViewProjection, uToPrevious;
uniform vec4 uSphere, uScreenMotion;
uniform vec3 uCameraPosition, uForward;
uniform float uOrtho, uScreenScale;
varying vec2 vUv;
vec2 previousUv(vec2 ndc) {
  if (uSphere.w > 0.0) {
    vec4 p = uInverseViewProjection * vec4(ndc, 0.5, 1.0);
    vec3 o = uOrtho > 0.5 ? p.xyz / p.w : uCameraPosition;
    vec3 d = uOrtho > 0.5 ? uForward : normalize(p.xyz / p.w - uCameraPosition);
    vec3 oc = o - uSphere.xyz;
    float b = dot(oc, d), h = b * b - dot(oc, oc) + uSphere.w * uSphere.w;
    if (h >= 0.0) {
      float t = -b - sqrt(h);
      if (uOrtho > 0.5 || t > 0.0) {
        vec4 q = uPreviousViewProjection * (uToPrevious * vec4(o + d * t, 1.0));
        return q.xy / q.w * 0.5 + 0.5;
      }
    }
  }
  return (uScreenMotion.zw + (ndc - uScreenMotion.xy) * uScreenScale) * 0.5 + 0.5;
}
// Catmull-Rom from five bilinear taps keeps reprojected history from blurring.
vec4 history(vec2 uv) {
  vec2 size = vec2(textureSize(uHistory, 0)), p = uv * size, t1 = floor(p - 0.5) + 0.5, f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (t1 - 1.0) / size, t3 = (t1 + 2.0) / size, t12 = (t1 + w2 / w12) / size;
  vec4 c = texture2D(uHistory, vec2(t12.x, t0.y)) * w12.x * w0.y + texture2D(uHistory, vec2(t0.x, t12.y)) * w0.x * w12.y
    + texture2D(uHistory, t12) * w12.x * w12.y + texture2D(uHistory, vec2(t3.x, t12.y)) * w3.x * w12.y
    + texture2D(uHistory, vec2(t12.x, t3.y)) * w12.x * w3.y;
  return c / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
}
void main() {
  vec2 size = vec2(textureSize(uCurrent, 0)), native = vec2(textureSize(uHistory, 0));
  // Texel i holds the sky at reduced position i + 0.5 - uJitter.
  vec2 at = vUv * size + uJitter;
  ivec2 base = ivec2(floor(at)), top = ivec2(size) - 1;
  vec2 offset = at - vec2(base) - 0.5, delta = offset * native / size;
  // Jittered samples near this pixel, and a smooth neighbourhood box: weights
  // fall off with distance, so the box does not step at the reduced grid.
  vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  float weight = 0.0, total = 0.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec3 c = texelFetch(uCurrent, clamp(base + ivec2(x, y), ivec2(0), top), 0).rgb;
      vec2 d = delta - vec2(x, y) * native / size, r = offset - vec2(x, y);
      float w = exp(-2.3 * dot(d, d)), b = exp(-0.5 * dot(r, r));
      sum += c * w;
      weight += w;
      m1 += c * b;
      m2 += c * c * b;
      total += b;
    }
  vec3 mean = m1 / total, spread = sqrt(max(m2 / total - mean * mean, 0.0)) * mix(1.5, 2.5, uStill) + 0.004;
  // Today's picture: the stretched, lightly sharpened current frame.
  vec2 uv = at / size, o = 1.0 / size;
  vec3 up = texture2D(uCurrent, uv).rgb;
  vec3 a = texture2D(uCurrent, uv + vec2(o.x, 0.0)).rgb, b = texture2D(uCurrent, uv - vec2(o.x, 0.0)).rgb;
  vec3 c = texture2D(uCurrent, uv + vec2(0.0, o.y)).rgb, d = texture2D(uCurrent, uv - vec2(0.0, o.y)).rgb;
  up = clamp(up + (up * 4.0 - a - b - c - d) * ${(SHARPEN / 4).toFixed(4)}, min(up, min(min(a, b), min(c, d))), max(up, max(max(a, b), max(c, d))));
  vec2 previous = previousUv(vUv * 2.0 - 1.0);
  vec4 old = vec4(0.0);
  if (uHistoryValid > 0.5 && all(greaterThanEqual(previous, vec2(0.0))) && all(lessThanEqual(previous, vec2(1.0)))) {
    old = history(previous);
    old.a *= ${STILL_WEIGHT.toFixed(1)};
    old.rgb = clamp(old.rgb, min(up, mean - spread), max(up, mean + spread));
    // Where a sample lands close by and disagrees with history, something moved
    // that reprojection does not follow (drifting cloud): trust history less.
    // With the clock stopped, disagreement is mostly thin rivers falling
    // between samples, so it costs less; the clamp still catches lightning.
    vec3 miss = abs(sum / max(weight, 1e-4) - old.rgb) / spread;
    old.a *= mix(1.0, mix(0.3, 0.8, uStill), smoothstep(0.6, 0.95, weight) * smoothstep(0.4, 1.0, max(miss.r, max(miss.g, miss.b))));
  }
  // Unstable (fast clock) views lean on today's picture and a short history.
  float most = mix(1.0, mix(${HISTORY_WEIGHT.toFixed(1)}, ${STILL_WEIGHT.toFixed(1)}, uStill), uStability), prior = mix(4.0, 0.1, uStability);
  old.a = clamp(old.a, 0.0, most);
  vec3 colour = (old.rgb * old.a + sum + up * prior) / (old.a + weight + prior);
  // Eight bits a channel: rounding at random, in proportion, keeps small
  // updates from sticking, so history converges instead of freezing.
  uvec4 h = uvec4(uvec2(gl_FragCoord.xy), uint(uFrame), 0u) * uvec4(1597334677u, 3812015801u, 2798796415u, 1u);
  uint k = (h.x ^ h.y ^ h.z) * 2654435769u;
  uvec4 bits = uvec4(k, k * 1664525u + 1013904223u, k * 22695477u + 1u, k * 1103515245u + 12345u);
  vec4 noise = vec4(bits >> 8u) / 16777216.0;
  gl_FragColor = clamp(vec4(colour, min(old.a + weight, most) / ${STILL_WEIGHT.toFixed(1)}) + (noise - 0.5) / 255.0, 0.0, 1.0);
}`

const presentShader = /* glsl */ `
uniform sampler2D uInput, uGlow;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec4 sky = texture2D(uInput, vUv);
  if (uStrength > 0.0) sky.rgb += texture2D(uGlow, vUv).rgb * uStrength;
  // Triangular dither of one level, fixed to the screen: the soft outer glow
  // has no steps, and nothing changes from frame to frame.
  uvec2 h = uvec2(gl_FragCoord.xy) * uvec2(1597334677u, 3812015801u);
  uint k = (h.x ^ h.y) * 2654435769u;
  vec2 noise = vec2(uvec2(k, k * 1664525u + 1013904223u) >> 8u) / 16777216.0;
  gl_FragColor = vec4(sky.rgb + (noise.x + noise.y - 1.0) / 255.0, 1.0);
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
  /** Whether the canvas sky is sharpened to native size over a few frames: about twice the sky's GPU time. */
  temporal: () => boolean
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
  const resolve = material(
    resolveShader,
    {
      uCurrent: { value: null },
      uHistory: { value: null },
      uJitter: { value: new THREE.Vector2() },
      uHistoryValid: { value: 0 },
      uStability: { value: 1 },
      uStill: { value: 0 },
      uFrame: { value: 0 },
      uInverseViewProjection: { value: new THREE.Matrix4() },
      uPreviousViewProjection: { value: new THREE.Matrix4() },
      uToPrevious: { value: new THREE.Matrix4() },
      uSphere: { value: new THREE.Vector4() },
      uScreenMotion: { value: new THREE.Vector4() },
      uCameraPosition: { value: new THREE.Vector3() },
      uForward: { value: new THREE.Vector3() },
      uOrtho: { value: 0 },
      uScreenScale: { value: 1 },
    },
    { blending: THREE.NoBlending },
  )
  const present = material(
    presentShader,
    { uInput: { value: null }, uGlow: { value: null }, uStrength: { value: 0 } },
    { blending: THREE.NoBlending },
  )
  // The canvas sky's native-size history for temporal super-resolution, drawn alternately.
  const temporal = {
    /** The jittered samples, unlike the canvas sky without multisampling: the jitter antialiases. */
    samples: undefined as THREE.WebGLRenderTarget | undefined,
    targets: [] as THREE.WebGLRenderTarget[],
    valid: false,
    frame: 0,
    time: 0,
    anchor: undefined as THREE.Object3D | undefined,
    viewProjection: new THREE.Matrix4(),
    planet: new THREE.Matrix4(),
    spin: new THREE.Quaternion(),
    stability: 1,
    still: 0,
    /** The planet's previous centre (x, y) and radius (z) in normalized device coordinates. */
    disc: new THREE.Vector3(),
  }
  const discNow = new THREE.Vector3(),
    spinNow = new THREE.Quaternion(),
    viewProjectionNow = new THREE.Matrix4(),
    unjittered = new THREE.Matrix4(),
    jittered = new THREE.Matrix4(),
    centre = new THREE.Vector3(),
    edge = new THREE.Vector3()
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
    radius: 0,
    viewCentre: new THREE.Vector3(),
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
    temporal.targets.splice(0).forEach(target => target.dispose())
    temporal.samples?.dispose()
    temporal.samples = undefined
    temporal.valid = false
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
  /** A reduced sky to stretch, or with `native` a finished full-size one to present. */
  type ReducedSky = { buffer: THREE.WebGLRenderTarget; sharp: THREE.Object3D[]; stale: number; offset: THREE.Vector2; native?: boolean }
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
  /** The planet's sphere in the sky, which carries the parallax history follows. */
  function findAnchor(sky: THREE.Scene) {
    let anchor: THREE.Object3D | undefined
    sky.traverseVisible(object => {
      if (!anchor && (object.name === 'solid-planet' || object.name === 'gas-planet')) anchor = object
    })
    return anchor
  }
  /** The planet's centre and radius in normalized device coordinates, or the screen centre without one. */
  function discOf(anchor: THREE.Object3D | undefined, camera: THREE.Camera, radius: number, into: THREE.Vector3) {
    if (!anchor || !radius) return into.set(0, 0, 1)
    anchor.getWorldPosition(centre)
    edge.setFromMatrixColumn(camera.matrixWorld, 1).normalize().multiplyScalar(radius).add(centre)
    centre.project(camera)
    edge.project(camera)
    return into.set(centre.x, centre.y, Math.max(1e-6, Math.abs(edge.y - centre.y)))
  }
  /**
   * The canvas sky by temporal super-resolution: a jittered reduced draw,
   * resolved with the reprojected history into a native-size buffer.
   */
  function drawTemporal(sky: THREE.Scene, camera: THREE.Camera, sharp: THREE.Object3D[], scale: number): ReducedSky {
    if (!temporal.samples) {
      temporal.samples = new THREE.WebGLRenderTarget(1, 1, { ...hdr, colorSpace: THREE.SRGBColorSpace, depthBuffer: true })
      // Canvas output and programs, as for the canvas sky.
      ;(temporal.samples as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
    }
    const buffer = temporal.samples
    buffer.texture.userData.pointScale = scale
    renderer.getDrawingBufferSize(size)
    buffer.setSize(Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale)))
    // History holds display colour, as the canvas does, in eight bits a channel.
    for (let i = 0; i < 2; i++)
      temporal.targets[i] ??= new THREE.WebGLRenderTarget(1, 1, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      })
    const [previous, next] = temporal.frame & 1 ? temporal.targets : [temporal.targets[1], temporal.targets[0]]
    if (next.width !== size.x || next.height !== size.y) {
      temporal.targets.forEach(target => target.setSize(size.x, size.y))
      temporal.valid = false
    }
    const anchor = findAnchor(sky)
    let radius = 0
    if (anchor instanceof THREE.Mesh && anchor.geometry instanceof THREE.SphereGeometry)
      radius = anchor.geometry.parameters.radius * anchor.getWorldScale(surfaceScale).x
    const jitter = JITTER[temporal.frame % JITTER.length]
    unjittered.copy(camera.projectionMatrix)
    const e = jittered.copy(unjittered).elements,
      jx = (2 * jitter.x) / buffer.width,
      jy = (2 * jitter.y) / buffer.height
    // Shifts clip space by whole jitter, for perspective and orthographic projections alike.
    for (let column = 0; column < 4; column++) {
      e[column * 4] += jx * e[column * 4 + 3]
      e[column * 4 + 1] += jy * e[column * 4 + 3]
    }
    camera.projectionMatrix.copy(jittered)
    // Clouds drift and evolve with the clock, which reprojection cannot follow:
    // while the clock turns the surface quickly on screen, samples are filtered
    // as before and history is short. Turning the view keeps full history.
    if (anchor) anchor.getWorldQuaternion(spinNow)
    const spinPixels = anchor === temporal.anchor ? spinNow.angleTo(temporal.spin) * temporal.disc.z * size.y * 0.5 : 0
    temporal.stability += (1 - THREE.MathUtils.smoothstep(spinPixels, 0.25, 0.8) - temporal.stability) * 0.25
    // A stopped clock changes nothing on purpose but lightning: the clamp can be wide.
    temporal.still += (1 - THREE.MathUtils.smoothstep(spinPixels, 0.01, 0.05) - temporal.still) * 0.25
    temporal.spin.copy(spinNow)
    // Samples are filtered for the destination's pixels; history averages them.
    footprint.value = THREE.MathUtils.lerp(1, buffer.width / size.x, temporal.stability)
    try {
      renderer.setRenderTarget(buffer)
      renderer.render(sky, camera)
    } finally {
      footprint.value = 1
      // The renderer replaces the projection itself when it switches to a reversed depth buffer.
      if (camera.projectionMatrix.equals(jittered)) camera.projectionMatrix.copy(unjittered)
    }
    // Drawing updated the camera's matrices.
    viewProjectionNow.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    discOf(anchor, camera, radius, discNow)
    const now = performance.now()
    // History survives what reprojection follows; a new subject, a frame gap
    // (which covers context loss) or a jump to a different framing restart it.
    const valid =
      temporal.valid &&
      anchor === temporal.anchor &&
      now - temporal.time < 250 &&
      Math.abs(Math.log(discNow.z / temporal.disc.z)) < 0.5 &&
      Math.hypot(discNow.x - temporal.disc.x, discNow.y - temporal.disc.y) < 0.5
    const u = resolve.uniforms
    u.uCurrent.value = buffer.texture
    u.uHistory.value = previous.texture
    u.uJitter.value.copy(jitter)
    u.uHistoryValid.value = valid ? 1 : 0
    u.uStability.value = temporal.stability
    u.uStill.value = temporal.still
    u.uFrame.value = temporal.frame % 64
    u.uInverseViewProjection.value.copy(viewProjectionNow).invert()
    u.uPreviousViewProjection.value.copy(temporal.viewProjection)
    const orthographic = (camera as THREE.OrthographicCamera).isOrthographicCamera === true
    u.uOrtho.value = orthographic ? 1 : 0
    camera.getWorldPosition(u.uCameraPosition.value)
    camera.getWorldDirection(u.uForward.value)
    if (radius) {
      anchor!.getWorldPosition(centre)
      u.uSphere.value.set(centre.x, centre.y, centre.z, radius)
      // World now to world then, rigidly with the planet.
      u.uToPrevious.value.copy(anchor!.matrixWorld).invert().premultiply(temporal.planet)
    } else u.uSphere.value.set(0, 0, 0, 0)
    u.uScreenMotion.value.set(discNow.x, discNow.y, temporal.disc.x, temporal.disc.y)
    u.uScreenScale.value = temporal.disc.z / discNow.z
    quad.material = resolve
    renderer.setRenderTarget(next)
    renderer.render(quadScene, quadCamera)
    temporal.valid = true
    temporal.anchor = anchor
    temporal.time = now
    temporal.frame++
    temporal.viewProjection.copy(viewProjectionNow)
    if (anchor) temporal.planet.copy(anchor.matrixWorld)
    temporal.disc.copy(discNow)
    return { buffer: next, sharp, stale: -1, offset: noOffset, native: true }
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
    const temporalSky = destination === null && options.temporal() && planetFeature('temporal')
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
    if (temporalSky) return drawTemporal(sky, camera, sharp, scale)
    const anchor = findAnchor(sky)
    const buffer = skyBuffer(destination, scale)
    let half = -1
    if (destination === null) {
      if (!skyHistory) skyHistory = new THREE.WebGLRenderTarget(1, 1, { ...hdr, colorSpace: THREE.SRGBColorSpace })
      if (skyHistory.width !== buffer.width || skyHistory.height !== buffer.height) {
        skyHistory.setSize(buffer.width, buffer.height)
        refresh.valid = false
      }
      camera.getWorldQuaternion(rotationNow)
      if (anchor) {
        anchor.getWorldPosition(anchorPoint).applyMatrix4(camera.matrixWorldInverse)
        centre.copy(anchorPoint).applyMatrix4(camera.projectionMatrix)
        anchorNow.set(centre.x, centre.y).multiplyScalar(0.5).addScalar(0.5)
      } else anchorNow.set(0.5, 0.5)
      const now = performance.now(),
        last = refresh.anchors[(refresh.frame + 1) & 1]
      // A stale half is safe only while surface features and the terminator
      // move less than a quarter of a destination pixel. Ordinary spin fits;
      // inspect drags and accelerated clocks must refresh both halves together.
      let appearancePixels = 0,
        radius = 0
      const perspective = camera instanceof THREE.PerspectiveCamera
      if (anchor instanceof THREE.Mesh && anchor.geometry instanceof THREE.SphereGeometry) {
        anchor.getWorldQuaternion(surfaceRotationNow)
        radius = anchor.geometry.parameters.radius * anchor.getWorldScale(surfaceScale).x
        // A perspective pixel spans more world space at depth. Use the nearest
        // point on the sphere so a close pass stays conservative.
        const depth = perspective ? Math.max(1e-6, -anchorPoint.z - radius) : 1
        const pixels = (radius * Math.max(Math.abs(projection[0]) * size.x, Math.abs(projection[5]) * size.y)) / (2 * depth)
        const material = anchor.material
        const sun = material instanceof THREE.ShaderMaterial ? material.uniforms.uSun?.value : undefined
        if (sun instanceof THREE.Vector3) sunlightNow.copy(sun).applyQuaternion(surfaceRotationNow).normalize()
        else sunlightNow.copy(refresh.sunlight)
        appearancePixels = pixels * Math.max(surfaceRotationNow.angleTo(refresh.surfaceRotation), sunlightNow.angleTo(refresh.sunlight))
      }
      const whole =
        !refresh.valid ||
        anchor !== refresh.anchor ||
        Math.abs(radius - refresh.radius) > radius * 1e-9 ||
        // A translated perspective view changes scale or parallax, even
        // when the centre stays fixed. A screen-space shift cannot follow it.
        (perspective && !anchorPoint.equals(refresh.viewCentre)) ||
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
      refresh.radius = radius
      refresh.viewCentre.copy(anchorPoint)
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
    if (reduced.native) {
      quad.material = present
      present.uniforms.uInput.value = reduced.buffer.texture
      present.uniforms.uGlow.value = glow ?? null
      present.uniforms.uStrength.value = glow ? STRENGTH : 0
    } else quad.material = copy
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
    /** A live edit replaces the picture even when the camera and clock stand still. */
    invalidate() {
      refresh.valid = temporal.valid = false
    },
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
      resolve.dispose()
      present.dispose()
      occluder.dispose()
      depthOnly.dispose()
    },
  }
}
