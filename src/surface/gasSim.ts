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
import { planetFeature } from './features.js'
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
/*
 * Origins blend in latitude and unwrapped longitude. Gas sheared along a jet
 * sits at longitudes far apart in neighbouring texels; blending the chords would
 * pull it off its latitude, a zigzag at every shear line that each step would
 * mix in further. Near the poles, where longitude means little, chords take over.
 */
struct SimBlend { vec3 chord; float y, lon, ref; };
float simLon(vec3 q, float ref) { return dot(q.xz,q.xz)>1e-12?atan(q.z,q.x):ref; }
SimBlend simBlendStart(vec3 ref) { return SimBlend(vec3(0.0),0.0,0.0,simLon(ref,0.0)); }
void simBlendAdd(inout SimBlend b, vec3 q, float w) {
  float d=simLon(q,b.ref)-b.ref; d-=6.28318530718*floor(d/6.28318530718+0.5);
  b.chord+=q*w; b.y+=q.y*w; b.lon+=d*w;
}
vec3 simBlendEnd(SimBlend b) {
  float y=clamp(b.y,-1.0,1.0), r=sqrt(1.0-y*y), lon=b.ref+b.lon;
  return normalize(mix(vec3(r*cos(lon),y,r*sin(lon)),b.chord,smoothstep(0.9,0.98,abs(y))));
}
/** Bilinear origin lookup from texelFetch: Float32 maps need no float-linear extension. */
vec3 simMap(highp sampler2D map, vec3 p) {
  ivec2 size=textureSize(map,0);
  vec2 texel=simUv(p)*vec2(size)-0.5, i=floor(texel), f=texel-i;
  int x0=int(i.x); x0=((x0%size.x)+size.x)%size.x; int x1=(x0+1)%size.x;
  int y0=clamp(int(i.y),0,size.y-1), y1=clamp(int(i.y)+1,0,size.y-1);
  vec3 a=texelFetch(map,ivec2(x0,y0),0).xyz;
  SimBlend b=simBlendStart(a);
  simBlendAdd(b,a,(1.0-f.x)*(1.0-f.y)); simBlendAdd(b,texelFetch(map,ivec2(x1,y0),0).xyz,f.x*(1.0-f.y));
  simBlendAdd(b,texelFetch(map,ivec2(x0,y1),0).xyz,(1.0-f.x)*f.y); simBlendAdd(b,texelFetch(map,ivec2(x1,y1),0).xyz,f.x*f.y);
  return simBlendEnd(b);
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
uniform vec3 uSimPhase;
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
    vec4 n=noised(turn*p*frequency+uSimSeed+float(i)*17.31+uSimPhase);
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

/** Cubic B-spline origin lookup (16 texel fetches): no creases or overshoot at map texels when magnified. */
const simMapCubic = /* glsl */ `
vec3 simMapCubic(highp sampler2D map, vec3 p) {
  ivec2 size=textureSize(map,0);
  vec2 texel=simUv(p)*vec2(size)-0.5, i=floor(texel), f=texel-i;
  vec2 g=1.0-f;
  vec4 wx=vec4(g.x*g.x*g.x,4.0-6.0*f.x*f.x+3.0*f.x*f.x*f.x,4.0-6.0*g.x*g.x+3.0*g.x*g.x*g.x,f.x*f.x*f.x)/6.0;
  vec4 wy=vec4(g.y*g.y*g.y,4.0-6.0*f.y*f.y+3.0*f.y*f.y*f.y,4.0-6.0*g.y*g.y+3.0*g.y*g.y*g.y,f.y*f.y*f.y)/6.0;
  ivec4 xs=(ivec4(int(i.x))+ivec4(-1,0,1,2)+size.x)%size.x;
  ivec4 ys=clamp(ivec4(int(i.y))+ivec4(-1,0,1,2),0,size.y-1);
  SimBlend b=simBlendStart(texelFetch(map,ivec2(xs.y,ys.y),0).xyz);
  for(int y=0;y<4;y++) for(int x=0;x<4;x++) simBlendAdd(b,texelFetch(map,ivec2(xs[x],ys[y]),0).xyz,wx[x]*wy[y]);
  return simBlendEnd(b);
}
`

/**
 * One weather step: M_next(p) = M(S(p)). S is a short midpoint back-trace along
 * the wind (where gas at p was one step ago), then M says where that gas came from.
 */
const composeFragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uGasSimWind;
uniform highp sampler2D uThen;
uniform float uSimDt, uSimFirst;
${equirect}
void main() {
  vec3 p=simDirection(vUv);
  vec3 mid=normalize(p-texture(uGasSimWind,simUv(p)).xyz*uSimDt*0.5);
  vec3 q=normalize(p-texture(uGasSimWind,simUv(mid)).xyz*uSimDt);
  gl_FragColor=vec4(uSimFirst>0.5?q:simMap(uThen,q),1.0);
}`

/** The gas look at n for gas that came from p. The bake's resolve and the surface's magnified path share it. */
const simLook = () => /* glsl */ `
uniform vec3 uSimStormDye; // dye carried by the flow, storm tint strength, spiral arms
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
vec3 gasSimLook(vec3 n, vec3 p, out float nowMask) {
  // Storm dye starts in each vortex core and is wound into spiral arms by the
  // flow; the eye glow stays where the vortex is now.
  float stormMask,eye,nowEye;
  stormAt(p,uSimStormDye.z,stormMask,eye); stormAt(n,0.0,nowMask,nowEye);
  stormMask=mix(nowMask,stormMask,uSimStormDye.x)*${lookLiteral('gasStorm', 'uSimStormDye.y')}; eye=nowEye;
  vec3 albedo=gasResolvedCloud(n,p,stormMask,eye);
  ${gasLookShading}
  return albedo;
}
`

/** The existing gas look, evaluated where each texel's gas came from. */
function resolveFragment(flow: boolean) {
  return /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform highp sampler2D uOrigin, uGasSimFrozen;
uniform vec4 uGasSimLive; // sub-step, young weight, young map is the identity, maps valid
uniform vec3 uGasLook;
// This pass bakes at the map's own resolution, outside the temporal draw.
const float uFootprint=1.0;
${equirect}
${surfaceNoiseLookup}
${flow ? `#define GAS_PERCEPTUAL_PALETTE\n${gasFlowPalette}` : ''}
${gasAppearanceSampling}
${simLook()}
void main() {
  vec3 n=simDirection(vUv);
  // The young map (this half cycle) and, through it, the frozen one (the half
  // cycle before): gas twice as old. They cross-fade as the young one ages.
  vec3 g=uGasSimLive.z>0.5?n:simMap(uOrigin,n), albedo=vec3(0.0);
  float nowMask;
  if(uGasSimLive.y<1.0) albedo=clamp(gasSimLook(n,simMap(uGasSimFrozen,g),nowMask),0.0,1.0)*(1.0-uGasSimLive.y);
  if(uGasSimLive.y>0.0) albedo+=clamp(gasSimLook(n,g,nowMask),0.0,1.0)*uGasSimLive.y;
  // Square-root storage: 8-bit mipmaps without dark-palette banding.
  gl_FragColor=vec4(sqrt(clamp(albedo,0.0,1.0)),nowMask);
}`
}

/**
 * Runtime: one mipmapped fetch (two on high when the weather is frozen, for
 * slow zonal drift). Live weather moves each pixel the rest of the way along
 * the wind between steps. With `sharp`, magnified pixels evaluate the look
 * themselves from the retained origin maps, so band edges and folds stay
 * crisp below a colour texel.
 */
export const gasSimSampling = (sharp: boolean) => /* glsl */ `
uniform sampler2D uGasSimColour, uGasSimWind;
uniform float uGasSimReady, uGasSimTime;
uniform vec4 uGasSimFlow; // drift on/off, drift period seconds, drift scale, unused
uniform vec4 uGasSimLive; // sub-step, young weight, young map is the identity, maps valid
${jets}
${equirect}
${sharp ? `uniform highp sampler2D uOrigin, uGasSimFrozen;\n${simMapCubic}\n${simLook()}` : ''}
#ifdef GAS_FINE_DETAIL
// Treat bright plumes as raised decks. A central difference along the
// projected sunlight picks out their lit and shaded edges as the bands turn.
float gasDeckLight(vec3 n, float footprint) {
  float mu=dot(n,uSun);
  vec3 tangent=uSun-n*mu;
  float spacing=max(0.0025,footprint*1.25);
  float lod=max(0.0,log2(spacing*float(textureSize(uGasSimColour,0).x)/6.2831853));
  vec3 toward=textureLod(uGasSimColour,simUv(normalize(n+tangent*spacing)),lod).rgb;
  vec3 away=textureLod(uGasSimColour,simUv(normalize(n-tangent*spacing)),lod).rgb;
  float slope=dot(away-toward,vec3(0.25,0.6,0.15))*0.003/spacing;
  return 1.0+clamp(slope,-0.36,0.36)*smoothstep(-0.02,0.12,mu);
}
#endif
vec3 gasSimAlbedo(vec3 n) {
  vec2 uv=simUv(n);
  vec2 dx,dy;
  gasGradients(uv,dx,dy);
  vec3 m=n;
  if(uGasSimLive.x>0.0) {
    m=normalize(n-texture(uGasSimWind,uv).xyz*uGasSimLive.x);
    vec2 moved=simUv(m)-uv;
    uv+=vec2(moved.x-round(moved.x),moved.y);
  }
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
  vec3 albedo=c.rgb*c.rgb;
  ${
    sharp
      ? `#ifndef GAS_SIM_FAR
  vec2 size=vec2(textureSize(uGasSimColour,0));
  float sharp=(1.0-smoothstep(0.25,0.45,max(length(dx*size),length(dy*size))))*uGasSimLive.w;
  // Derivatives inside are only undefined where the weight is already zero.
  if(sharp>0.0) {
    #ifdef GAS_PERCEPTUAL_OPTIONAL
    gasPerceptual=true;
    #endif
    vec3 g=uGasSimLive.z>0.5?m:simMapCubic(uOrigin,m), near=vec3(0.0);
    float nowMask;
    if(uGasSimLive.y<1.0) near=clamp(gasSimLook(m,simMapCubic(uGasSimFrozen,g),nowMask),0.0,1.0)*(1.0-uGasSimLive.y);
    if(uGasSimLive.y>0.0) near+=clamp(gasSimLook(m,g,nowMask),0.0,1.0)*uGasSimLive.y;
    #ifdef GAS_PERCEPTUAL_OPTIONAL
    gasPerceptual=false;
    #endif
    albedo=mix(albedo,near,sharp);
  }
  #endif`
      : ''
  }
#ifdef GAS_FINE_DETAIL
  albedo*=gasDeckLight(m,max(length(dFdx(n)),length(dFdy(n))));
#endif
  return albedo;
}
`

type Uniforms = Record<string, THREE.IUniform>
type SimSettings = { mapWidth: number; colourWidth: number; steps: number; phaseSteps: number; flow: boolean }
function settings(tier: SurfaceQuality): SimSettings {
  // Weather identity is independent of quality. Only runtime filtering/drift varies.
  return { mapWidth: 1024, colourWidth: tier === 'max' ? 4096 : 2048, steps: 96, phaseSteps: 32, flow: tier === 'high' || tier === 'max' }
}
/** Shared seconds per weather step. A half cycle, one full bake of `steps`, is 20 minutes. */
const STEP_SECONDS = 12.5
/** At most this many steps are taken in one frame; a larger jump in time rebuilds over several frames. */
const CATCH_UP_STEPS = 3

/** Seed offset for the curl noise from the saved flow seed (no new identity). */
function seedOffset(seed: number) {
  const a = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0,
    b = Math.imul(seed ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0
  return new THREE.Vector3((a % 4096) * 0.37, (b % 4096) * 0.41, ((a ^ b) % 4096) * 0.29)
}
/** Bounded noise offset of one wind phase, from its integer index: large clocks keep float precision. */
function phaseOffset(phase: number, target: THREE.Vector3) {
  const h = (salt: number) => Math.imul(Math.imul(phase | 0, 0x9e3779b1) ^ salt, 0x85ebca6b) >>> 20
  return target.set(h(0x27d4eb2f) * 0.37, h(0x165667b1) * 0.41, h(0xd3a2646c) * 0.29)
}

/**
 * Gas weather as a pure function of shared time. Time is cut into steps; each
 * step composes one short back-trace onto an origin map. A young map holds
 * this half cycle (restarted from the identity every `steps` steps) and a
 * frozen map the half cycle before, so young∘frozen is gas twice as old. The
 * look cross-fades from the old gas to the young as the young map ages, and
 * both share their recent folds, so the fade does not double edges. At a
 * restart the young map becomes the frozen one and the picture is unchanged.
 * Any time's maps are rebuilt from at most two half cycles of steps, so late
 * joins, quality changes and context restoration show the same sky. With live
 * weather switched off the time is held at step 0: one bake of `steps`.
 *
 * Bakes in yielded preparation slices before the surface becomes visible.
 * Preparation may start before the worker's weather field is installed: the
 * final resolve waits for it a frame at a time. The owning view cancels pending
 * slices on disposal; asynchronous shader compilation settles before its
 * resources are released.
 */
export function createGasSim(definition: GasGiantDefinition, shared: Uniforms, tier: SurfaceQuality, flow: boolean) {
  const config = settings(tier)
  const live = planetFeature('gaslive')
  const jetStrength = 1.2
  const uniforms = {
    uGasSimColour: { value: null as THREE.Texture | null },
    uGasSimReady: { value: 0 },
    uGasSimTime: { value: 0 },
    uGasSimFlow: { value: new THREE.Vector4(config.flow && !live ? 1 : 0, 240, 0.02, 0) },
    uGasSimLive: { value: new THREE.Vector4(0, 0, 1, 0) },
    uSimJets: { value: new THREE.Vector4(jetStrength, definition.bands, 0, 0) },
    // Read by the resolve pass and the surface: young and frozen origin maps and the wind.
    uOrigin: { value: null as THREE.Texture | null },
    uGasSimFrozen: { value: null as THREE.Texture | null },
    uGasSimWind: { value: null as THREE.Texture | null },
    uSimStormDye: { value: new THREE.Vector3(0.6, 1, 1) },
  }
  const simUniforms = {
    uSimNoise: {
      value: new THREE.Vector4(0.008, 12, 3, 0.45),
    },
    uSimSeed: { value: seedOffset(definition.flowSeed) },
    uSimPhase: { value: new THREE.Vector3() },
    uSimDt: { value: 1 / config.steps },
    uSimFirst: { value: 1 },
    uThen: { value: null as THREE.Texture | null },
  }
  const all = { ...shared, ...uniforms, ...simUniforms, uSimJets: uniforms.uSimJets }
  const material = (fragmentShader: string) =>
    new THREE.ShaderMaterial({ uniforms: all, vertexShader: quadVertex, fragmentShader, depthTest: false, depthWrite: false })
  const materials = {
    wind: material(windFragment),
    compose: material(composeFragment),
    resolve: material(resolveFragment(flow)),
  }
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), materials.wind)
  quad.frustumCulled = false
  const scene = new THREE.Scene().add(quad),
    camera = new THREE.OrthographicCamera()
  const sliceBudget = 8

  let colour: THREE.WebGLRenderTarget | undefined
  let wind: THREE.WebGLRenderTarget | undefined
  /** Origin maps: the young one, the frozen one and a spare to compose into. */
  let maps: THREE.WebGLRenderTarget[] = []
  const slots = { young: { index: 0, identity: true }, frozen: { index: 1, identity: true } }
  let spare = 2,
    windPhase: number | undefined,
    /** The step the maps hold, and the step shared time asks for. */
    built: number | undefined,
    wanted = 0,
    fraction = 0,
    started = 0,
    contextCanvas: HTMLCanvasElement | undefined
  const stats = { bakeMs: 0, maxSliceMs: 0, passes: 0, memoryBytes: 0, mapFormat: '', status: 'pending' }
  const releaseWork = () => {
    ;[...maps, wind].forEach(target => target?.dispose())
    maps = []
    wind = undefined
    windPhase = built = undefined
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
    const age = (((built ?? 0) % config.steps) + config.steps) % config.steps
    uniforms.uOrigin.value = slots.young.identity ? null : maps[slots.young.index].texture
    uniforms.uGasSimFrozen.value = maps[slots.frozen.index]?.texture ?? null
    uniforms.uGasSimLive.value.y = age / config.steps
    uniforms.uGasSimLive.value.z = slots.young.identity ? 1 : 0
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
    wind = target(THREE.HalfFloatType, THREE.LinearFilter)
    maps = [0, 1, 2].map(() => target(mapType, THREE.NearestFilter))
    colour?.dispose()
    const colourWidth = Math.min(config.colourWidth, renderer.capabilities.maxTextureSize ?? config.colourWidth)
    colour = new THREE.WebGLRenderTarget(colourWidth, colourWidth / 2, {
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
    uniforms.uGasSimWind.value = wind.texture
    const texels = config.mapWidth * mapHeight,
      mapTexel = floatMap ? 16 : 8
    // Live weather keeps the wind and all three maps; frozen weather keeps the colour and one map.
    const colourBytes = colourWidth * (colourWidth / 2) * 4 * (4 / 3)
    stats.memoryBytes = Math.round(colourBytes + (live ? texels * (8 + 3 * mapTexel) : texels * mapTexel))
    stats.mapFormat = `${floatMap ? 'rgba32f' : 'rgba16f'} ${config.mapWidth}x${mapHeight}`
    uniforms.uOrigin.value = uniforms.uGasSimFrozen.value = simUniforms.uThen.value = null
  }
  function windFor(renderer: THREE.WebGLRenderer, phase: number) {
    if (windPhase === phase) return
    phaseOffset(phase, simUniforms.uSimPhase.value)
    draw(renderer, materials.wind, wind!)
    windPhase = phase
  }
  /** Composes step `step` onto a map: where gas at the end of the step was before it. */
  function compose(renderer: THREE.WebGLRenderer, slot: { index: number; identity: boolean }, step: number) {
    // Steady 2D flow only shears along fixed streamlines; switching fields every few steps folds gas chaotically.
    windFor(renderer, Math.floor(step / config.phaseSteps))
    simUniforms.uSimFirst.value = slot.identity ? 1 : 0
    simUniforms.uThen.value = maps[slot.index].texture
    draw(renderer, materials.compose, maps[spare])
    ;[slot.index, spare] = [spare, slot.index]
    slot.identity = false
  }
  /** One step forward in time; at the end of a half cycle the young map is frozen and a new one starts. */
  function advance(renderer: THREE.WebGLRenderer) {
    const step = built!
    compose(renderer, slots.young, step)
    built = step + 1
    if (built % config.steps === 0) {
      ;[slots.frozen.index, slots.young.index] = [slots.young.index, slots.frozen.index]
      slots.young.identity = true
    }
    // The wind of the step being shown: pixels move along it until the next one.
    windFor(renderer, Math.floor(built / config.phaseSteps))
  }
  /** Every pass that rebuilds the maps for one step from scratch; the last one resolves. */
  function plan(step: number) {
    const start = Math.floor(step / config.steps) * config.steps
    const passes: ((renderer: THREE.WebGLRenderer) => void)[] = [
      () => {
        slots.young.identity = slots.frozen.identity = true
        built = undefined
      },
    ]
    for (let s = start - config.steps; s < start; s++) passes.push(renderer => compose(renderer, slots.frozen, s))
    passes.push(() => (built = start))
    for (let s = start; s < step; s++) passes.push(renderer => advance(renderer))
    passes.push(renderer => windFor(renderer, Math.floor(step / config.phaseSteps)))
    passes.push(renderer => {
      resolve(renderer)
      uniforms.uGasSimColour.value = colour!.texture
      uniforms.uGasSimReady.value = 1
      uniforms.uGasSimLive.value.w = 1
      // Frozen weather keeps only the map the resolve pass reads.
      if (!live) {
        maps.forEach((target, i) => i !== slots.frozen.index && target.dispose())
        wind?.dispose()
        uniforms.uGasSimWind.value = null
      }
    })
    return passes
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
    uniforms.uGasSimReady.value = uniforms.uGasSimLive.value.w = 0
    uniforms.uGasSimColour.value = uniforms.uOrigin.value = uniforms.uGasSimFrozen.value = uniforms.uGasSimWind.value = null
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
  /** Bakes the maps for the wanted step in yielded slices; `initial` allocates and compiles first. */
  function bake(renderer: THREE.WebGLRenderer, initial: boolean): Promise<void> {
    needsRestart = cancelled = false
    stats.maxSliceMs = 0
    const steps = (preparation = createFramePreparation())
    started = performance.now()
    const run = async () => {
      if (initial) {
        await steps.step(() => setup(renderer)) // allocate
        for (const [name, which] of Object.entries(materials)) {
          await steps.step(() => {
            quad.material = which
            return compileForTarget(renderer, name === 'resolve' ? colour! : maps[0], scene, camera)
          })
        }
      } else uniforms.uGasSimLive.value.w = 0
      const passes = plan(wanted)
      stats.passes = passes.length
      let pass = 0
      while (pass < passes.length) {
        // Tracing is complete. Resume when the worker delivers pixels or this bake is cancelled.
        if (!cancelled && pass === passes.length - 1 && !shared.uGasWeather.value) {
          await new Promise<void>(resolve => (wakeResolve = resolve))
          wakeResolve = undefined
        }
        await steps.step(() => {
          const restore = preserveRenderTarget(renderer)
          const start = performance.now()
          try {
            for (let i = 0; i < sliceBudget && pass < passes.length; i++) {
              // Only the resolve reads the worker's weather field: the wind and its traces bake before it arrives.
              if (pass === passes.length - 1 && !shared.uGasWeather?.value) break
              passes[pass++](renderer)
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
        if (initial) releaseWork()
        uniforms.uGasSimReady.value = uniforms.uGasSimLive.value.w = 0
        uniforms.uGasSimColour.value = uniforms.uOrigin.value = uniforms.uGasSimFrozen.value = null
        throw error
      })
      .finally(() => {
        pending = undefined
        if (disposed) disposeResources()
      })
    return pending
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
    return bake(renderer, true)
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
      if (!live) return
      const steps = time / STEP_SECONDS
      wanted = Math.floor(steps)
      fraction = steps - wanted
    },
    /** After presentation uniforms change: the next draw resolves the colour again if the resolve pass reads them. */
    restyle() {
      stale = true
    },
    /** Before each planet draw: steps the weather to shared time, or resolves after a presentation edit. A bake still running reads the new uniforms itself. */
    render(renderer: THREE.WebGLRenderer) {
      if (disposed || pending || uniforms.uGasSimReady.value !== 1 || renderer.getContext().isContextLost()) return
      const behind = wanted - (built ?? wanted)
      if (behind < 0 || behind > CATCH_UP_STEPS) {
        // A jump in time: keep the last colour, unmoved, while the maps are rebuilt.
        uniforms.uGasSimLive.value.x = 0
        bake(renderer, false).catch(error => {
          if (!disposed && !contextLost) console.warn('Gas weather rebuild failed', error)
        })
        return
      }
      if (behind > 0 || (stale && resolveKey() !== resolvedKey)) {
        const restore = preserveRenderTarget(renderer)
        try {
          for (let i = 0; i < behind; i++) advance(renderer)
          resolve(renderer)
        } finally {
          restore()
        }
      }
      stale = false
      uniforms.uGasSimLive.value.x = live ? fraction / config.steps : 0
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
