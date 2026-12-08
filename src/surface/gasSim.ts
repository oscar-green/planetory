import { lookLiteral } from './lookTuning.js'
import * as THREE from 'three'
import type { GasGiantDefinition } from '../generator/gasDefinition.js'
import type { SurfaceQuality } from './view.js'
import { gasFlowPalette } from './gasFlow.js'
import { gasAppearanceSampling } from './gasAppearance.js'
import { surfaceNoiseLookup } from './detailNoise.js'
import { forgeNoise } from './procedural/noise.js'
import { gasLookShading } from './worldLooks.js'
import { createFramePreparation } from '../framePreparation.js'
import { compileForTarget, preserveRenderTarget } from '../shaderPreparation.js'

/*
 * Gas giant weather baked by advecting
 * the cloud deck through piecewise-steady curl wind fields instead of warping
 * noise per pixel. Idea after "gaseous-giganticus" (S. Cameron, GPL; no code used)
 * and characteristic-map advection (semi-Lagrangian back-tracing of positions).
 *
 * 1. Wind: one stream function per planet (zonal jets that follow the saved band
 *    count, curl noise, and the saved storms as shielded vortices); the wind is
 *    its surface curl. Discretization is approximate, not a mass-conserving solver.
 * 2. Origin map: for every texel, where that gas sat a fixed time ago, found by
 *    composing short back-traces (Float32 when renderable).
 * 3. Resolve: the existing gas look evaluated at those origins into a mipmapped
 *    colour texture. Drawing then reads one texture. The final origin map is kept,
 *    so a palette, contrast or gas look edit re-runs only this pass.
 */
/** Shared lat/long convention of the gas weather map: x east from +X toward +Z, y north. */
const equirect = /* glsl */ `
vec3 simDirection(vec2 uv) {
  float lon=(uv.x-0.5)*6.28318530718, lat=(uv.y-0.5)*3.14159265359;
  return vec3(cos(lat)*cos(lon),sin(lat),cos(lat)*sin(lon));
}
vec2 simUv(vec3 p) {
  float lon=dot(p.xz,p.xz)>1e-12?atan(p.z,p.x):0.0;
  return vec2(lon/6.28318530718+0.5,atan(p.y,length(p.xz))/3.14159265359+0.5);
}
/** Bilinear origin lookup from texelFetch: Float32 maps need no float-linear extension. */
vec3 simMap(highp sampler2D map, vec3 p) {
  ivec2 size=textureSize(map,0);
  vec2 texel=simUv(p)*vec2(size)-0.5, i=floor(texel), f=texel-i;
  int x0=int(i.x); x0=((x0%size.x)+size.x)%size.x; int x1=(x0+1)%size.x;
  int y0=clamp(int(i.y),0,size.y-1), y1=clamp(int(i.y)+1,0,size.y-1);
  vec3 a=texelFetch(map,ivec2(x0,y0),0).xyz, b=texelFetch(map,ivec2(x1,y0),0).xyz;
  vec3 c=texelFetch(map,ivec2(x0,y1),0).xyz, d=texelFetch(map,ivec2(x1,y1),0).xyz;
  return normalize(mix(mix(a,b,f.x),mix(c,d,f.x),f.y));
}
`
const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`

/** Zonal jet angular speed; the colour belts use the same two waves. */
const jets = /* glsl */ `
uniform vec4 uSimJets; // strength, bands, unused, unused
float jetSpeed(float y) {
  float phase=y*uSimJets.y*3.14159265359;
  return uSimJets.x*(0.30*cos(phase)+0.17*0.47*cos(phase*0.47+1.8))/0.38;
}
float jetStream(float y) {
  float k=uSimJets.y*3.14159265359, phase=y*k;
  return uSimJets.x*(0.30*sin(phase)+0.17*sin(phase*0.47+1.8))/(0.38*k);
}
`

const windFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uGasSettings;
uniform int uGasStormCount;
uniform vec3 uGasStormNormal[10], uGasStormTangent[10], uGasStormBitangent[10], uGasStormShape[10];
uniform vec4 uSimNoise; // amplitude, base frequency, vortex gain, shield width
uniform vec3 uSimSeed;
uniform float uSimPhase;
${equirect}
${jets}
${forgeNoise}
void main() {
  vec3 p=simDirection(vUv);
  // Background stream function: jets plus curl noise, strongest where bands shear.
  float psi=jetStream(p.y); vec3 grad=vec3(0.0,jetSpeed(p.y),0.0);
  float frequency=uSimNoise.y, amplitude=uSimNoise.x*(0.55+uGasSettings.y);
  mat3 turn=mat3(1.0);
  for(int i=0;i<5;i++) {
    vec4 n=noised(turn*p*frequency+uSimSeed+float(i)*17.31+uSimPhase*vec3(31.7,11.3,23.9));
    psi+=amplitude*n.x; grad+=amplitude*frequency*(transpose(turn)*n.yzw);
    frequency*=2.07; amplitude*=0.36; turn=FORGE_TURN*turn;
  }
  // Saved storms: shielded vortices. Flow goes around them; inside it spins.
  float shield=1.0; vec3 shieldGrad=vec3(0.0), vortexGrad=vec3(0.0);
  for(int i=0;i<10;i++) {
    if(i>=uGasStormCount) break;
    vec3 shape=uGasStormShape[i];
    float facing=smoothstep(0.15,0.45,dot(p,uGasStormNormal[i]));
    if(facing<=0.0) continue;
    vec3 du=uGasStormTangent[i]/shape.x, dv=uGasStormBitangent[i]/shape.y;
    float u=dot(p,du), v=dot(p,dv), r2=u*u+v*v;
    float core=exp(-r2)*facing; vec3 coreGrad=-2.0*core*(u*du+v*dv);
    float wide=exp(-r2*uSimNoise.w)*facing*0.97; vec3 wideGrad=-2.0*uSimNoise.w*wide*(u*du+v*dv);
    // Twist is the turn the core makes over the whole simulated time.
    float circulation=-shape.z*uSimNoise.z*shape.x*shape.y*0.5;
    vortexGrad+=circulation*coreGrad;
    shieldGrad=shieldGrad*(1.0-wide)-shield*wideGrad; shield*=1.0-wide;
  }
  grad=shield*grad+psi*shieldGrad+vortexGrad;
  gl_FragColor=vec4(cross(p,grad),1.0);
}`

/** One short back-trace per texel: where gas at p was dt ago (midpoint rule). */
const traceFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uWind;
uniform float uSimDt;
${equirect}
void main() {
  vec3 p=simDirection(vUv);
  vec3 v1=texture(uWind,simUv(p)).xyz;
  vec3 mid=normalize(p-v1*uSimDt*0.5);
  vec3 v2=texture(uWind,simUv(mid)).xyz;
  gl_FragColor=vec4(normalize(p-v2*uSimDt),1.0);
}`

/** M_next(p) = M(S(p)): first step back, then look up where that gas came from. */
const composeFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform highp sampler2D uFirst, uThen;
${equirect}
void main() {
  ivec2 texel=ivec2(gl_FragCoord.xy);
  vec3 q=texelFetch(uFirst,texel,0).xyz;
  gl_FragColor=vec4(simMap(uThen,q),1.0);
}`

/** The existing gas look, evaluated where each texel's gas came from. */
function resolveFragment(flow: boolean) {
  return /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform highp sampler2D uOrigin;
uniform vec3 uGasLook;
uniform vec3 uSimStormDye; // dye carried by the flow, storm tint strength, spiral arms
${equirect}
${surfaceNoiseLookup}
${flow ? `#define GAS_PERCEPTUAL_PALETTE\n${gasFlowPalette}` : ''}
${gasAppearanceSampling}
void stormAt(vec3 p, float arms, out float stormMask, out float eye) {
  stormMask=0.0; eye=0.0;
  for(int i=0;i<10;i++) {
    if(i>=uGasStormCount || dot(p,uGasStormNormal[i])<=0.0) continue;
    vec3 shape=uGasStormShape[i];
    vec2 q=vec2(dot(p,uGasStormTangent[i])/shape.x,dot(p,uGasStormBitangent[i])/shape.y);
    float r2=dot(q,q);
    // Two dye arms across the core; the vortex's faster centre winds them into spirals.
    float arm=mix(1.0,0.3+0.7*smoothstep(-0.3,0.5,sin(2.0*atan(q.y,q.x)+r2*1.5)),arms*smoothstep(0.02,0.3,r2));
    stormMask=max(stormMask,(1.0-smoothstep(0.15,2.25,r2))*0.45*arm);
    eye=max(eye,1.0-smoothstep(0.025,0.15,r2));
  }
}
void main() {
  vec3 n=simDirection(vUv);
  vec3 p=simMap(uOrigin,n);
  // Storm dye starts in each vortex core and is wound into spiral arms by the
  // flow; the eye glow stays where the vortex is now.
  float stormMask,eye,nowMask,nowEye;
  stormAt(p,uSimStormDye.z,stormMask,eye); stormAt(n,0.0,nowMask,nowEye);
  stormMask=mix(nowMask,stormMask,uSimStormDye.x)*${lookLiteral('gasStorm', 'uSimStormDye.y')}; eye=nowEye;
  vec3 albedo=gasResolvedCloud(n,p,stormMask,eye);
  ${gasLookShading}
  // Square-root storage: 8-bit mipmaps without dark-palette banding.
  gl_FragColor=vec4(sqrt(clamp(albedo,0.0,1.0)),nowMask);
}`
}

/** Runtime: one mipmapped fetch (two on high, for slow zonal drift). */
export const gasSimSampling = /* glsl */ `
uniform sampler2D uGasSimColour;
uniform float uGasSimReady, uGasSimTime;
uniform vec4 uGasSimFlow; // drift on/off, drift period seconds, drift scale, unused
${jets}
vec3 gasSimAlbedo(vec3 n) {
  float longitude=dot(n.xz,n.xz)>1e-12?atan(n.z,n.x):0.0;
  vec2 uv=vec2(longitude/6.28318530718+0.5,atan(n.y,length(n.xz))/3.14159265359+0.5);
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x); dy.x-=round(dy.x);
  vec4 c;
  if(uGasSimFlow.x>0.5) {
    // Two-phase flow map: bands slide past each other at their jet speed and the
    // phases cross-fade before the offset becomes visible as stretching.
    float t0=fract(uGasSimTime/uGasSimFlow.y), t1=fract(t0+0.5);
    float drift=jetSpeed(n.y)*uGasSimFlow.z/6.28318530718;
    vec4 a=textureGrad(uGasSimColour,uv-vec2(drift*(t0-0.5),0.0),dx,dy);
    vec4 b=textureGrad(uGasSimColour,uv-vec2(drift*(t1-0.5),0.0),dx,dy);
    c=mix(a,b,abs(2.0*t0-1.0));
  } else c=textureGrad(uGasSimColour,uv,dx,dy);
  return c.rgb*c.rgb;
}
`

type Uniforms = Record<string, THREE.IUniform>
type SimSettings = { mapWidth: number; colourWidth: number; steps: number; phases: number; flow: boolean }
function settings(tier: SurfaceQuality): SimSettings {
  // Weather identity is independent of quality. Only runtime filtering/drift varies.
  return { mapWidth: 1024, colourWidth: 2048, steps: 96, phases: 3, flow: tier === 'high' }
}

/** Seed offset for the curl noise from the saved flow seed (no new identity). */
function seedOffset(seed: number) {
  const a = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0,
    b = Math.imul(seed ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0
  return new THREE.Vector3((a % 4096) * 0.37, (b % 4096) * 0.41, ((a ^ b) % 4096) * 0.29)
}

/**
 * Bakes in yielded preparation slices before the surface becomes visible.
 * Preparation may start before the worker's weather field is installed: the
 * final resolve waits for it a frame at a time. The owning view cancels pending
 * slices on disposal; asynchronous shader compilation settles before its
 * resources are released.
 */
export function createGasSim(definition: GasGiantDefinition, shared: Uniforms, tier: SurfaceQuality, flow: boolean) {
  const config = settings(tier)
  const jetStrength = 1.2
  const uniforms = {
    uGasSimColour: { value: null as THREE.Texture | null },
    uGasSimReady: { value: 0 },
    uGasSimTime: { value: 0 },
    uGasSimFlow: { value: new THREE.Vector4(config.flow ? 1 : 0, 240, 0.02, 0) },
    uSimJets: { value: new THREE.Vector4(jetStrength, definition.bands, 0, 0) },
    // Read only by the resolve pass; on the surface material too so texture accounting sees what is retained.
    uOrigin: { value: null as THREE.Texture | null },
  }
  const simUniforms = {
    uSimNoise: {
      value: new THREE.Vector4(0.008, 12, 3, 0.45),
    },
    uSimSeed: { value: seedOffset(definition.flowSeed) },
    uSimPhase: { value: 0 },
    uSimDt: { value: 1 / config.steps },
    uSimStormDye: { value: new THREE.Vector3(0.6, 1, 1) },
    uWind: { value: null as THREE.Texture | null },
    uFirst: { value: null as THREE.Texture | null },
    uThen: { value: null as THREE.Texture | null },
  }
  const all = { ...shared, ...uniforms, ...simUniforms, uSimJets: uniforms.uSimJets }
  const material = (fragmentShader: string) =>
    new THREE.ShaderMaterial({ uniforms: all, vertexShader: quadVertex, fragmentShader, depthTest: false, depthWrite: false })
  const materials = {
    wind: material(windFragment),
    trace: material(traceFragment),
    compose: material(composeFragment),
    resolve: material(resolveFragment(flow)),
  }
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), materials.wind)
  quad.frustumCulled = false
  const scene = new THREE.Scene().add(quad),
    camera = new THREE.OrthographicCamera()
  const sliceBudget = 4

  let colour: THREE.WebGLRenderTarget | undefined
  let work: THREE.WebGLRenderTarget[] = []
  let pass = 0,
    started = 0,
    contextCanvas: HTMLCanvasElement | undefined
  // The wind changes a few times during the run: steady 2D flow only shears
  // along fixed streamlines, while switching fields folds gas chaotically.
  const phases = Math.max(1, Math.min(config.steps >> 1, config.phases))
  type Pass = { kind: 'setup' } | { kind: 'wind'; phase: number } | { kind: 'trace' } | { kind: 'compose' } | { kind: 'resolve' }
  const plan: Pass[] = [{ kind: 'setup' }]
  for (let phase = 0, done = 0; phase < phases; phase++) {
    const until = Math.round(((phase + 1) * config.steps) / phases)
    plan.push({ kind: 'wind', phase }, { kind: 'trace' })
    for (; done < until; done++) if (done > 0) plan.push({ kind: 'compose' })
  }
  plan.push({ kind: 'resolve' })
  const stats = { bakeMs: 0, maxSliceMs: 0, passes: plan.length, memoryBytes: 0, mapFormat: '', status: 'pending' }
  const releaseWork = () => {
    work.forEach(target => target.dispose())
    work = []
  }
  /** Every presentation input the resolve pass reads; a change after the bake means resolving again. */
  const resolveKey = () => {
    const { uGasPalette, uGasFlowLab, uGasSettings, uGasLook } = shared
    return JSON.stringify([uGasPalette.value, uGasFlowLab?.value, uGasSettings.value.z, uGasLook.value.x, uGasLook.value.y])
  }
  let resolvedKey = '',
    stale = false
  function resolve(renderer: THREE.WebGLRenderer) {
    resolvedKey = resolveKey()
    // Three regenerates the colour target's mipmaps after the draw.
    draw(renderer, materials.resolve, colour!)
  }

  function draw(renderer: THREE.WebGLRenderer, which: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) {
    quad.material = which
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
  }
  function setup(renderer: THREE.WebGLRenderer) {
    const mapHeight = config.mapWidth / 2
    const floatMap = renderer.extensions.has('EXT_color_buffer_float')
    const target = (type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter) =>
      new THREE.WebGLRenderTarget(config.mapWidth, mapHeight, {
        type,
        format: THREE.RGBAFormat,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: false,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        generateMipmaps: false,
      })
    releaseWork()
    const mapType = floatMap ? THREE.FloatType : THREE.HalfFloatType
    // Wind, one step back, and two ping-pong origin maps.
    work = [
      target(THREE.HalfFloatType, THREE.LinearFilter),
      target(mapType, THREE.NearestFilter),
      target(mapType, THREE.NearestFilter),
      target(mapType, THREE.NearestFilter),
    ]
    colour?.dispose()
    colour = new THREE.WebGLRenderTarget(config.colourWidth, config.colourWidth / 2, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      generateMipmaps: true,
      anisotropy: Math.min(4, renderer.capabilities.getMaxAnisotropy()),
    })
    colour.texture.colorSpace = THREE.NoColorSpace
    const texels = config.mapWidth * mapHeight,
      mapTexel = floatMap ? 16 : 8
    // The colour and the one origin map are retained; the wind and two maps are freed after the bake.
    stats.memoryBytes = Math.round(config.colourWidth * (config.colourWidth / 2) * 4 * (4 / 3) + texels * mapTexel)
    const transient = (texels * (8 + 2 * mapTexel)) / 2 ** 20
    stats.mapFormat = `${floatMap ? 'rgba32f' : 'rgba16f'} ${config.mapWidth}x${mapHeight}, transient ${transient.toFixed(1)} MiB`
    simUniforms.uThen.value = uniforms.uOrigin.value = null
  }
  let composed = 0
  function step(renderer: THREE.WebGLRenderer) {
    const action = plan[pass]
    if (action.kind === 'setup') setup(renderer)
    else if (action.kind === 'wind') {
      simUniforms.uSimPhase.value = action.phase
      draw(renderer, materials.wind, work[0])
    } else if (action.kind === 'trace') {
      simUniforms.uWind.value = work[0].texture
      draw(renderer, materials.trace, work[1])
      simUniforms.uFirst.value = work[1].texture
      // The first step back is the whole history so far.
      simUniforms.uThen.value ??= work[1].texture
    } else if (action.kind === 'compose') {
      const out = work[2 + (composed++ % 2)]
      draw(renderer, materials.compose, out)
      simUniforms.uThen.value = out.texture
    } else {
      uniforms.uOrigin.value = simUniforms.uThen.value
      resolve(renderer)
      // Keep only the origin map the resolve pass reads.
      const origin = work.find(target => target.texture === uniforms.uOrigin.value)!
      work.forEach(target => target !== origin && target.dispose())
      work = [origin]
      simUniforms.uWind.value = simUniforms.uFirst.value = simUniforms.uThen.value = null
      uniforms.uGasSimColour.value = colour!.texture
      uniforms.uGasSimReady.value = 1
    }
    pass++
  }

  let disposed = false
  let preparation: ReturnType<typeof createFramePreparation> | undefined
  let pending: Promise<void> | undefined
  let ownerRenderer: THREE.WebGLRenderer | undefined
  let contextLost = false
  let needsRestart = false
  let cancelled = false
  let wakeResolve: (() => void) | undefined
  const cancel = () => {
    cancelled = true
    preparation?.cancel()
    wakeResolve?.()
  }
  const invalidate = () => {
    contextLost = needsRestart = true
    cancel()
    uniforms.uGasSimReady.value = 0
    uniforms.uGasSimColour.value = uniforms.uOrigin.value = null
  }
  const restart = () => {
    contextLost = false
    const renderer = ownerRenderer
    if (!renderer || disposed) return
    // A lost context can interrupt compileAsync. Let that owner settle before
    // allocating the replacement targets; never reuse its readiness promise.
    void prepare(renderer).catch(error => {
      if (!disposed && !contextLost) console.warn('Gas weather restoration failed', error)
    })
  }
  function disposeResources() {
    releaseWork()
    colour?.dispose()
    Object.values(materials).forEach(m => m.dispose())
    quad.geometry.dispose()
  }
  function prepare(renderer: THREE.WebGLRenderer): Promise<void> {
    if (disposed) return Promise.reject(new Error('Gas simulation disposed'))
    if (contextLost || renderer.getContext().isContextLost()) return Promise.reject(new Error('Gas simulation context lost'))
    if (pending) return needsRestart ? pending.catch(() => {}).then(() => prepare(renderer)) : pending
    if (uniforms.uGasSimReady.value === 1) return Promise.resolve()
    if (!renderer.extensions.has('EXT_color_buffer_float')) {
      stats.status = 'unsupported: using canonical shader'
      return Promise.resolve()
    }
    ownerRenderer = renderer
    if (!contextCanvas) {
      contextCanvas = renderer.domElement
      contextCanvas.addEventListener('webglcontextlost', invalidate)
      contextCanvas.addEventListener('webglcontextrestored', restart)
    }
    needsRestart = cancelled = false
    pass = composed = 0
    stats.maxSliceMs = 0
    const steps = (preparation = createFramePreparation())
    started = performance.now()
    const run = async () => {
      await steps.step(() => step(renderer)) // allocate
      for (const [name, which] of Object.entries(materials)) {
        await steps.step(() => {
          quad.material = which
          return compileForTarget(renderer, name === 'resolve' ? colour! : work[0], scene, camera)
        })
      }
      while (pass < plan.length) {
        // Tracing is complete. Resume when the worker delivers pixels or this bake is cancelled.
        if (!cancelled && plan[pass].kind === 'resolve' && !shared.uGasWeather.value) {
          await new Promise<void>(resolve => (wakeResolve = resolve))
          wakeResolve = undefined
        }
        await steps.step(() => {
          const restore = preserveRenderTarget(renderer)
          const start = performance.now()
          try {
            for (let i = 0; i < sliceBudget && pass < plan.length; i++) {
              // Only the resolve reads the worker's weather field: the wind and its traces bake before it arrives.
              if (plan[pass].kind === 'resolve' && !shared.uGasWeather?.value) break
              step(renderer)
              if (performance.now() - start >= 3) break
            }
          } finally {
            restore()
          }
          stats.maxSliceMs = Math.max(stats.maxSliceMs, performance.now() - start)
        })
      }
      stats.bakeMs = performance.now() - started
      stats.status = 'ready'
    }
    pending = run()
      .catch(error => {
        releaseWork()
        uniforms.uGasSimReady.value = 0
        uniforms.uGasSimColour.value = uniforms.uOrigin.value = null
        throw error
      })
      .finally(() => {
        pending = undefined
        if (disposed) disposeResources()
      })
    return pending
  }
  return {
    uniforms,
    stats,
    prepare,
    cancel,
    fieldInstalled() {
      wakeResolve?.()
    },
    update(time: number) {
      uniforms.uGasSimTime.value = ((time % 240) + 240) % 240
    },
    /** After presentation uniforms change: the next draw resolves the colour again if the resolve pass reads them. */
    restyle() {
      stale = true
    },
    /** Before each planet draw. A bake still running reads the new uniforms itself. */
    render(renderer: THREE.WebGLRenderer) {
      if (!stale || disposed || pending || uniforms.uGasSimReady.value !== 1 || renderer.getContext().isContextLost()) return
      stale = false
      if (resolveKey() === resolvedKey) return
      const restore = preserveRenderTarget(renderer)
      try {
        resolve(renderer)
      } finally {
        restore()
      }
    },
    dispose(afterSettled: () => void = () => {}) {
      disposed = true
      contextCanvas?.removeEventListener('webglcontextlost', invalidate)
      contextCanvas?.removeEventListener('webglcontextrestored', restart)
      cancel()
      if (pending) return pending.then(afterSettled, afterSettled)
      else {
        disposeResources()
        afterSettled()
      }
    },
  }
}
