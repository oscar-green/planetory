import * as THREE from 'three'
import { seedFor } from '../generator/noise.js'
import { CYCLONE_SLOTS } from './clouds.js'
import { surfaceNoiseLookup } from './detailNoise.js'
import { createFramePreparation } from '../framePreparation.js'
import { compileForTarget, preserveRenderTarget } from '../shaderPreparation.js'

/*
 * Simulated weather: clouds are rendered into a cube map by a few GPU passes
 * instead of evaluated per pixel every frame.
 *
 * A steady, divergence-free wind (zonal jets and curl-noise eddies) advects a
 * seeded cloud pattern. Fronts, comma tails, convective clusters and clear
 * subtropics are sources and sinks of that pattern, so they cost nothing per
 * frame. The state is never stepped: each snapshot traces every texel backwards
 * along the wind for its age, so weather is a pure function of shared time. A
 * client that joins late, restores a lost context or changes quality computes
 * the same sky. Two advected phases restart half a cycle apart and cross-fade
 * (the flow-map trick), so the pattern never winds up indefinitely.
 *
 * Storms live on a seeded schedule of clock time (weatherStorms): born, spun up,
 * carried along a track and filled in, then reborn elsewhere. Their spin is not
 * traced. Each snapshot turns the pattern about every storm by the spin it has
 * wound since the phase began, which is exact for a lone storm and never turns
 * cloud backwards as a storm weakens.
 */

/** Shared seconds between snapshots; motion within one is well below a texel. */
const SNAPSHOT_SECONDS = 10
/** Seconds of shared time for one advection phase to age from 0 to 1. */
const CYCLE_SECONDS = 1800
const TRACE_STEPS = 8
const VELOCITY_SIZE = 96
/** Faces drawn per snapshot slot: the snapshot's six, then six of its small wind cube. */
const SLOT_FACES = 12
/** Every tier uses one resolution so quality changes keep the same sky. */
export const WEATHER_SIZE = 384
/** Wind is stored as RGBA8 on every device: speeds within +-WIND_RANGE radians per cycle. */
const WIND_RANGE = 1.5
const LOWS_PER_HEMISPHERE = 7
/** Wall-clock milliseconds a live cover or storminess edit takes to grow or shrink the storms. */
const RESTYLE_MS = 700
export const STORM_SLOTS = CYCLONE_SLOTS + 2 * LOWS_PER_HEMISPHERE
/** Mean clock seconds from one storm's birth in a slot to the next's: tropical cyclones, then lows. */
const CYCLONE_GENERATION = 420,
  LOW_GENERATION = 300
/** The last part of each generation is calm: the old storm is gone before the next is born elsewhere. */
const CALM = 0.15
/** Clock seconds at full strength that wind a storm as far as the steady wind winds in one cycle. */
const SPIN_SECONDS = 400
/** Lows spin and cloud less than tropical cyclones. */
const LOW_STRENGTH = 0.6

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}
/** Strength over a storm's life v (0 at birth, 1 when filled in): spin-up, maturity, decay. */
const envelope = (v: number) => (v <= 0 || v >= 1 ? 0 : smooth(0, 0.3, v) * (1 - smooth(0.6, 1, v)))
/** Integral of the envelope from 0 to v. */
function wound(v: number) {
  const end = Math.min(Math.max(v, 0), 1),
    steps = 32
  let sum = 0
  for (let i = 0; i < steps; i++) sum += envelope(((i + 0.5) / steps) * end)
  return (sum / steps) * end
}
/** Weather-frame direction at latitude and eastward angle (east is cross(up, w), as in the wind). */
const direction = (latitude: number, east: number): [number, number, number] => [
  Math.cos(latitude) * Math.cos(east),
  Math.sin(latitude),
  -Math.cos(latitude) * Math.sin(east),
]

/**
 * Seeded storms in the drifting weather frame at clock `time`. Each slot hosts
 * one storm at a time: it is born at a seeded point, spins up, matures, travels
 * along its track and fills in, then after a calm spell the next one is born
 * elsewhere. Tropical cyclones form at low latitude, head west and recurve
 * poleward; lows run east along the storm tracks. Storminess sets how many
 * slots are active and how big their storms grow.
 *
 * Each storm is a unit centre with an angular radius signed by hemisphere, a
 * strength (spin and cloud) and its life: x is its envelope (0 to 1), y and z
 * the spin it has wound into each advected phase since that phase started at
 * `phaseStarts`, w how far its spiral arms have turned. Unused slots have
 * radius 0.
 */
export function weatherStorms(
  seed: number,
  coverage: number,
  storminess = 1,
  time = 0,
  phaseStarts: readonly [number, number] = [time, time],
) {
  const centres: [number, number, number, number][] = []
  const strength: number[] = [],
    life: [number, number, number, number][] = []
  const calm = () => {
    centres.push([0, 1, 0, 0])
    strength.push(0)
    life.push([0, 0, 0, 0])
  }
  const cycloneUnit = (label: string) => seedFor(seed, `cyclone:${label}`) / 0xffffffff
  const cycloneCount = Math.min(CYCLONE_SLOTS, 1 + Math.floor(cycloneUnit('count') * CYCLONE_SLOTS) + (storminess > 1 ? 1 : 0))
  for (let slot = 0; slot < STORM_SLOTS; slot++) {
    const unit = (label: string) => seedFor(seed, `storm-life:${slot}:${label}`) / 0xffffffff
    const tropical = slot < CYCLONE_SLOTS
    const active = tropical ? slot < cycloneCount : unit('quiet') * storminess >= 0.2
    if (coverage <= 0 || storminess <= 0 || !active) {
      calm()
      continue
    }
    const period = (tropical ? CYCLONE_GENERATION : LOW_GENERATION) * (0.8 + 0.4 * unit('period')),
      offset = unit('offset')
    const generation = Math.floor(time / period + offset),
      birth = (generation - offset) * period,
      lifetime = period * (1 - CALM)
    const v = (time - birth) / lifetime
    const born = (label: string) => seedFor(seed, `storm-life:${slot}:${generation}:${label}`) / 0xffffffff
    let latitude: number, east: number, radius: number
    if (tropical) {
      const hemisphere = born('hemisphere') < 0.5 ? -1 : 1
      // West with the trades, then recurving poleward and east.
      const west = 0.6 + 0.4 * born('west')
      latitude = hemisphere * (0.14 + 0.16 * born('latitude') + (0.4 + 0.2 * born('poleward')) * v * v)
      east = born('longitude') * Math.PI * 2 + west * (-v + 0.93 * v * v * v)
      radius = (0.12 + born('radius') * 0.1) * storminess * hemisphere
    } else {
      const hemisphere = slot - CYCLONE_SLOTS < LOWS_PER_HEMISPHERE ? 1 : -1,
        cell = (slot - CYCLONE_SLOTS) % LOWS_PER_HEMISPHERE
      // East along the storm track, edging poleward.
      latitude = hemisphere * (0.68 + 0.2 * born('latitude') + 0.12 * v)
      east = ((cell + 0.2 + born('longitude') * 0.6) / LOWS_PER_HEMISPHERE) * Math.PI * 2 + (0.5 + 0.4 * born('east')) * v
      radius = (0.1 + 0.07 * born('radius')) * (0.5 + 0.5 * storminess) * hemisphere
    }
    // Small at birth, broadening as it fills in.
    radius *= 0.55 + 0.45 * smooth(0, 0.35, v) + 0.25 * smooth(0.6, 1, v)
    const scale = tropical ? 1 : LOW_STRENGTH,
      winding = tropical ? 1 : 0.9
    // Spin wound since a phase started. Unwound as the storm fills in and over the calm spell, so it is gone before the next storm.
    const hold = 1 - smooth(0.7, 1 + CALM / (1 - CALM), v)
    const spin = (start: number) => ((wound(v) - wound((start - birth) / lifetime)) * lifetime * winding * hold) / SPIN_SECONDS
    centres.push([...direction(latitude, east), radius])
    strength.push(envelope(v) * scale)
    life.push([envelope(v), spin(phaseStarts[0]), spin(phaseStarts[1]), (wound(v) * lifetime * winding * 2) / SPIN_SECONDS])
  }
  return { centres, strength, life }
}

const fullScreen = /* glsl */ `
void main() { gl_Position=vec4(position.xy,0.0,1.0); }`

/** GL cube face convention: the texel at (s,t) of face f looks along this direction. */
const faceDirection = /* glsl */ `
uniform int uFace;
uniform float uSize;
vec3 faceDirection() {
  vec2 st=gl_FragCoord.xy/uSize*2.0-1.0;
  float sc=st.x,tc=st.y;
  vec3 d=uFace==0?vec3(1.0,-tc,-sc):uFace==1?vec3(-1.0,-tc,sc):uFace==2?vec3(sc,1.0,tc)
    :uFace==3?vec3(sc,-1.0,-tc):uFace==4?vec3(sc,-tc,1.0):vec3(-sc,-tc,-1.0);
  return normalize(d);
}`

const storms = /* glsl */ `
uniform vec4 uStorms[${STORM_SLOTS}];
// Per storm: envelope, spin wound into phases A and B, turn of the arms (see weatherStorms).
uniform vec4 uStormLife[${STORM_SLOTS}];
float sq(float x) { return x*x; }
float stormStrength(int i) { return uStormLife[i].x*(i<${CYCLONE_SLOTS}?1.0:${LOW_STRENGTH.toFixed(1)}); }
/** Spin about a storm centre at squared distance d2 (in radii), radians per cycle at full strength.
 * Fast core, slow skirt: the shear winds the pattern into spiral arms. */
float stormSpin(float d2) { return 4.0*exp(-d2*1.2)+0.8*exp(-d2*0.25); }`

/** Wind in radians per cycle. Tangent and divergence-free by construction:
 * zonal rotation about the axis, the surface curl of a noise stream function,
 * and rotation about each storm centre with a falloff that depends only on
 * distance from that centre. Snapshots trace the steady part (uStormWind 0)
 * and wind storms in closed form; the surface reads the whole wind. */
const velocityFragment = /* glsl */ `
${surfaceNoiseLookup}
${faceDirection}
${storms}
uniform vec3 uCloudSeed;
uniform float uStormWind;
float stream(vec3 w) {
  return terrainNoise(w*1.8+uCloudSeed*0.37)+0.4*terrainNoise(w*3.7-uCloudSeed*0.21+9.1);
}
void main() {
  vec3 w=faceDirection();
  float x=abs(w.y);
  // Relative to the mean drift: easterly trades, mid-latitude westerlies and
  // weak polar easterlies, as angular speed about the spin axis.
  float jets=-0.22*exp(-sq(x/0.28))+0.3*exp(-sq((x-0.62)/0.16))-0.12*exp(-sq((x-0.93)/0.07));
  vec3 v=jets*cross(vec3(0.0,1.0,0.0),w);
  float h=0.02;
  vec3 g=vec3(stream(w+vec3(h,0.0,0.0))-stream(w-vec3(h,0.0,0.0)),
              stream(w+vec3(0.0,h,0.0))-stream(w-vec3(0.0,h,0.0)),
              stream(w+vec3(0.0,0.0,h))-stream(w-vec3(0.0,0.0,h)))/(2.0*h);
  v+=cross(w,g)*0.1;
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 storm=uStorms[i];
    float radius=abs(storm.w);
    if(radius<=0.0||uStormWind<=0.0) continue;
    float d2=2.0*max(0.0,1.0-dot(w,storm.xyz))/(radius*radius);
    v+=sign(storm.w)*stormStrength(i)*stormSpin(d2)*cross(storm.xyz,w);
  }
  gl_FragColor=vec4(clamp(v/${WIND_RANGE.toFixed(1)}*0.5+0.5,0.0,1.0),1.0);
}`

/** One snapshot: two advected phases of the seeded pattern plus the stationary
 * circulation, stored before the coverage threshold so the surface can cut
 * crisp edges at any magnification. */
const snapshotFragment = /* glsl */ `
${surfaceNoiseLookup}
${faceDirection}
${storms}
uniform samplerCube uVelocity;
uniform vec3 uCloudSeed;
uniform float uClouds, uFootprint;
uniform vec4 uPhaseA, uPhaseB;
uniform vec2 uWeights;
const mat3 TURN=mat3(0.0,0.8,0.6,-0.8,0.36,-0.48,-0.6,-0.48,0.64);
float octave(vec3 p, float frequency) {
  float fade=1.0-smoothstep(0.18,0.65,uFootprint*frequency);
  return (terrainNoise(p*frequency)-0.5)*fade;
}
vec3 wind(vec3 w) {
  return (textureLod(uVelocity,w,0.0).xyz*2.0-1.0)*${WIND_RANGE.toFixed(1)};
}
/** Storms turn the pattern about their centres by the spin they have wound
 * into this phase: the exact trace of a lone storm, whatever its strength did. */
vec3 untwist(vec3 w, int phase) {
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 storm=uStorms[i];
    float radius=abs(storm.w);
    float turns=phase==0?uStormLife[i].y:uStormLife[i].z;
    if(radius<=0.0||turns<=0.0) continue;
    float d2=2.0*max(0.0,1.0-dot(w,storm.xyz))/(radius*radius);
    if(d2>20.0) continue;
    float angle=-sign(storm.w)*stormSpin(d2)*turns,c=cos(angle),s=sin(angle);
    w=w*c+cross(storm.xyz,w)*s+storm.xyz*dot(storm.xyz,w)*(1.0-c);
  }
  return w;
}
vec3 trace(vec3 w, float age) {
  float dt=age/${TRACE_STEPS.toFixed(1)};
  for(int i=0;i<${TRACE_STEPS};i++) {
    vec3 mid=normalize(w-wind(w)*dt*0.5);
    w=normalize(w-wind(mid)*dt);
  }
  return w;
}
/** Advected sources, all zero-mean: x streets and billows, y weather systems,
 * z frontal ridges, w convective towers. */
vec4 pattern(vec3 w, vec3 evolution) {
  vec3 p=vec3(w.x,w.y*1.65,w.z)*15.0+uCloudSeed+evolution;
  vec3 warp=vec3(terrainNoise(p*0.55),terrainNoise(p*0.55+11.7),terrainNoise(p*0.55-8.3));
  p+=(warp-0.5)*1.1;
  // The next octave is added per pixel (cloudLook.ts): the texture cannot hold it.
  float streets=octave(p,1.0)*0.24+octave(TURN*p+7.1,2.03)*0.17+octave(TURN*TURN*p-4.7,4.11)*0.12;
  vec3 e=evolution*0.05;
  // A broad octave gathers cloud into masses and clear skies.
  float systems=terrainNoise(vec3(w.x,w.y*1.4,w.z)*4.2+uCloudSeed*0.5+e)-0.5;
  // Long thin ridges across the storm tracks, curved by the flow.
  float ridge=1.0-abs(terrainNoise(vec3(w.x*3.1,w.y*7.5,w.z*3.1)+uCloudSeed*0.7+e)*2.0-1.0);
  // Clusters of domed convective towers.
  float cluster=smoothstep(0.35,0.85,terrainNoise(w*9.0+uCloudSeed*1.7+e));
  float domes=smoothstep(0.3,0.85,terrainNoise(w*38.0+uCloudSeed*2.3+e));
  return vec4(streets,systems,pow(ridge,5.0),cluster*(0.25+0.75*domes));
}
/** Storm influence: spiral arms, thickening, a clear eye, and the comma tail of
 * a cold front trailing equatorward and bending west. */
vec4 stormShapes(vec3 w) {
  float storm=0.0,eye=0.0,arms=0.0,front=0.0;
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 centre=uStorms[i];
    float radius=abs(centre.w),strength=stormStrength(i),grown=uStormLife[i].x;
    if(radius<=0.0||grown<=0.0) continue;
    float facing=dot(w,centre.xyz);
    if(facing<0.3) continue;
    float hemisphere=sign(centre.w);
    float d2=2.0*(1.0-facing)/(radius*radius);
    vec3 east=normalize(cross(vec3(0.0,1.0,0.0),centre.xyz)),north=cross(centre.xyz,east);
    // Storm-local coordinates in radii: x east, y poleward in either hemisphere.
    vec2 local=vec2(dot(w,east),dot(w,north)*hemisphere)/radius;
    float v=local.y,line=0.7+0.42*v-0.05*v*v,width=0.22+0.06*abs(v);
    // Lows' tails fade before they cross the equator. The tail grows as the storm matures.
    float reachTail=i>=${CYCLONE_SLOTS}?smoothstep(0.02,0.25,abs(w.y)):1.0;
    front=max(front,exp(-sq((local.x-line)/width))*smoothstep(1.0,-0.2,v)*smoothstep(-4.5,-2.0,v)
      *smoothstep(0.3,0.7,facing)*reachTail*smoothstep(0.15,0.75,grown));
    if(d2>14.0) continue;
    float d=sqrt(d2),reach=exp(-d2*0.45)*smoothstep(14.0,9.0,d2);
    float angle=atan(dot(w,north),dot(w,east));
    // The arms turn with the storm and clear lanes between them. A low has
    // one: its comma head, with a dry slot wrapping in behind.
    float count=i<${CYCLONE_SLOTS}?2.0:1.0;
    float spiral=0.5+0.5*cos(count*(angle-hemisphere*uStormLife[i].w)+hemisphere*5.5*log(d+0.08));
    arms+=reach*(spiral-0.45)*smoothstep(0.3,0.9,d)*strength*count;
    // Sinking air clears a ring round a cyclone, so it stands out from the tropical cloud.
    if(i<${CYCLONE_SLOTS}) arms-=0.4*strength*exp(-sq((d-2.3)/0.7));
    // A dense overcast gathers round a cyclone's core; a low stays a comma.
    storm=max(storm,reach*strength+(i<${CYCLONE_SLOTS}?2.0*exp(-d2*2.2)*strength:0.0));
    // A cyclone clears an eye once its arms have wound up; soft-edged, as a hard one prints the texel grid when magnified.
    if(i<${CYCLONE_SLOTS}) eye=max(eye,exp(-d2*60.0)*smoothstep(0.4,1.0,uStormLife[i].w)*smoothstep(0.3,0.7,grown));
  }
  return vec4(storm,eye,arms,front);
}
/** Zonal circulation by sine of latitude: equatorial convergence, subtropical
 * highs near 25 degrees, storm tracks near 50 degrees. */
float zonal(float latitude) {
  return 0.085*exp(-sq(latitude/0.13))-0.09*exp(-sq((latitude-0.43)/0.12))+0.06*exp(-sq((latitude-0.76)/0.13));
}
void main() {
  vec3 w=faceDirection();
  vec4 a=uWeights.x>0.0?pattern(trace(untwist(w,0),uPhaseA.w),uPhaseA.xyz):vec4(0.0);
  vec4 b=uWeights.y>0.0?pattern(trace(untwist(w,1),uPhaseB.w),uPhaseB.xyz):vec4(0.0);
  // Variance-preserving blend: contrast does not dip mid cross-fade.
  vec4 s=(a*uWeights.x+b*uWeights.y)/max(length(uWeights),1e-3);
  vec4 shapes=stormShapes(w);
  float latitude=abs(w.y),cover=smoothstep(0.0,0.25,uClouds);
  float fronts=s.z*exp(-sq((latitude-0.62)/0.17));
  float itcz=exp(-sq(w.y/0.11));
  float weather=0.5+s.x+s.y*0.26+zonal(latitude)*1.6*cover+shapes.x*0.1+shapes.z*0.4-shapes.y*0.4
    +(fronts*0.18+shapes.w*0.4)*cover+s.w*itcz*cover*0.45;
  gl_FragColor=vec4(weather,0.0,0.0,1.0);
}`

/**
 * Surface side. Declares the weather uniforms, weatherFrame (planet to drifting
 * weather frame), weatherField (the blended snapshots) and weatherNear (the
 * snapshot nearest in time, for smooth lighting and shadow reads).
 */
export const weatherSimSampling = /* glsl */ `
uniform float uClouds;
uniform vec2 uCloudDrift;
uniform vec3 uCloudSeed, uCloudEvolution;
uniform samplerCube uWeatherA, uWeatherB, uWeatherNear, uWeatherVelocity;
uniform float uWeatherMix;
const float WEATHER_TEXEL=${((Math.PI / 2 / WEATHER_SIZE) * 1.15).toFixed(6)};
vec3 weatherFrame(vec3 n) {
  return vec3(n.x*uCloudDrift.x-n.z*uCloudDrift.y,n.y,n.x*uCloudDrift.y+n.z*uCloudDrift.x);
}
// The same decoded wind drives cloud advection and ocean roughness.
vec3 weatherWind(vec3 w) {
  return (textureLod(uWeatherVelocity,w,0.0).xyz*2.0-1.0)*${WIND_RANGE.toFixed(1)};
}
float weatherField(vec3 w) {
  return mix(texture(uWeatherA,w).r,texture(uWeatherB,w).r,uWeatherMix);
}
float weatherNear(vec3 w, float lod) {
  return textureLod(uWeatherNear,w,lod).r;
}
`

function quadScene(material: THREE.ShaderMaterial) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(mesh)
  return { scene, geometry }
}

/** Cosmetic per-cycle offset of the seeded pattern; shared by every client. */
function cycleOffset(seed: number, phase: string, cycle: number) {
  return ['x', 'y', 'z'].map(axis => (seedFor(seed, `weather-cycle:${phase}:${cycle}:${axis}`) / 0xffffffff) * 64) as [
    number,
    number,
    number,
  ]
}

const modulo = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor

/**
 * Owns the steady wind and a ring of three snapshots, each with the whole wind
 * (storms included) at its time for the surface. The two around the current
 * time are shown; the next one is drawn one cube face per frame ahead of need,
 * so steady play never renders a whole snapshot in one frame. Its small wind
 * cube follows, one face per frame.
 */
export function createWeatherSim(options: {
  seed: number
  coverage: number
  storminess: number
  cloudSeed: THREE.Vector3
  noise: THREE.Texture
}) {
  const { seed } = options
  const camera = new THREE.OrthographicCamera()
  let coverage = options.coverage,
    storminess = options.storminess
  const stormUniforms = {
    uStorms: { value: Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4()) },
    uStormLife: { value: Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4()) },
  }
  /** A live edit in progress: storms ease from the old cover and storminess to the new over a moment. */
  let easing: { coverage: number; storminess: number; start: number; k: number } | undefined
  const target = (size: number, format: THREE.PixelFormat, mipmaps: boolean) => {
    const value = new THREE.WebGLCubeRenderTarget(size, {
      type: THREE.UnsignedByteType,
      format,
      minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: false,
    })
    value.texture.colorSpace = THREE.NoColorSpace
    return value
  }
  const velocity = target(VELOCITY_SIZE, THREE.RGBAFormat, false)
  const slots = [0, 1, 2].map(() => ({
    target: target(WEATHER_SIZE, THREE.RedFormat, true),
    wind: target(VELOCITY_SIZE, THREE.RGBAFormat, false),
    index: Number.NaN,
    faces: 0,
  }))
  const velocityMaterial = new THREE.ShaderMaterial({
    vertexShader: fullScreen,
    fragmentShader: velocityFragment,
    uniforms: {
      ...stormUniforms,
      uSurfaceNoise: { value: options.noise },
      uCloudSeed: { value: options.cloudSeed },
      uStormWind: { value: 0 },
      uFace: { value: 0 },
      uSize: { value: VELOCITY_SIZE },
    },
    depthTest: false,
    depthWrite: false,
  })
  const snapshotUniforms = {
    ...stormUniforms,
    uSurfaceNoise: { value: options.noise },
    uVelocity: { value: velocity.texture as THREE.Texture },
    uCloudSeed: { value: options.cloudSeed },
    uClouds: { value: options.coverage },
    // Texel footprint in pattern units: octaves finer than the snapshot fade out.
    uFootprint: { value: 15 * 1.65 * ((Math.PI / 2 / WEATHER_SIZE) * 1.15) },
    uPhaseA: { value: new THREE.Vector4() },
    uPhaseB: { value: new THREE.Vector4() },
    uWeights: { value: new THREE.Vector2() },
    uFace: { value: 0 },
    uSize: { value: WEATHER_SIZE },
  }
  const snapshotMaterial = new THREE.ShaderMaterial({
    vertexShader: fullScreen,
    fragmentShader: snapshotFragment,
    uniforms: snapshotUniforms,
    depthTest: false,
    depthWrite: false,
  })
  const velocityPass = quadScene(velocityMaterial),
    snapshotPass = quadScene(snapshotMaterial)
  const uniforms = {
    uWeatherVelocity: { value: slots[0].wind.texture as THREE.Texture },
    uWeatherA: { value: slots[0].target.texture as THREE.Texture },
    uWeatherB: { value: slots[1].target.texture as THREE.Texture },
    uWeatherNear: { value: slots[0].target.texture as THREE.Texture },
    uWeatherMix: { value: 0 },
  }
  let time = 0,
    velocityFaces = 0,
    boundCanvas: HTMLCanvasElement | undefined
  let disposed = false
  let preparation: ReturnType<typeof createFramePreparation> | undefined
  let pending: Promise<void> | undefined
  /** Forget every drawn face; the next render or a running preparation draws them again. */
  const redraw = () => {
    velocityFaces = 0
    for (const slot of slots) slot.index = Number.NaN
  }
  const invalidate = () => {
    preparation?.cancel()
    redraw()
  }
  /** Moves a live edit along. Slots keep their seeded tracks, so storms grow and shrink in place. */
  function ease(now: number) {
    if (!easing) return
    const t = Math.min(1, (now - easing.start) / RESTYLE_MS)
    easing.k = t * t * (3 - 2 * t)
    redraw()
    if (t >= 1) easing = undefined
  }
  /** Places the storms as they are at a snapshot's time, wound into its two phases. */
  function placeStorms(at: number, phaseStarts: readonly [number, number]) {
    const to = weatherStorms(seed, coverage, storminess, at, phaseStarts)
    const from = easing && weatherStorms(seed, easing.coverage, easing.storminess, at, phaseStarts)
    const k = easing?.k ?? 1
    stormUniforms.uStorms.value.forEach((storm, i) => {
      const a = from?.centres[i] ?? to.centres[i],
        b = to.centres[i]
      // A storm that appears or vanishes grows from, or shrinks to, the centre it has on the other side.
      const centre = a[3] === 0 ? b : b[3] === 0 ? a : b
      storm.set(centre[0], centre[1], centre[2], a[3] + (b[3] - a[3]) * k)
      const lifeA = from?.life[i] ?? to.life[i],
        lifeB = to.life[i]
      stormUniforms.uStormLife.value[i].fromArray(lifeA.map((value, j) => value + (lifeB[j] - value) * k))
    })
  }

  function drawFace(
    renderer: THREE.WebGLRenderer,
    cube: THREE.WebGLCubeRenderTarget,
    scene: THREE.Scene,
    face: { value: number },
    f: number,
    mipmaps: boolean,
  ) {
    face.value = f
    // Three generates the whole cube's mip chain after this draw.
    cube.texture.generateMipmaps = mipmaps && f === 5
    renderer.setRenderTarget(cube, f)
    renderer.render(scene, camera)
    cube.texture.generateMipmaps = false
  }

  function setPhases(index: number) {
    const u = (index * SNAPSHOT_SECONDS) / CYCLE_SECONDS
    const cycleA = Math.floor(u),
      ageA = u - cycleA
    const cycleB = Math.floor(u + 0.5),
      ageB = u + 0.5 - cycleB
    snapshotUniforms.uPhaseA.value.set(...cycleOffset(seed, 'a', cycleA), ageA)
    snapshotUniforms.uPhaseB.value.set(...cycleOffset(seed, 'b', cycleB), ageB)
    snapshotUniforms.uWeights.value.set(1 - Math.abs(2 * ageA - 1), 1 - Math.abs(2 * ageB - 1))
    placeStorms(index * SNAPSHOT_SECONDS, [cycleA * CYCLE_SECONDS, (cycleB - 0.5) * CYCLE_SECONDS])
  }

  /** Draws up to `faces` remaining faces for `index`: the snapshot's six, then its wind's six. */
  function advance(renderer: THREE.WebGLRenderer, index: number, faces: number) {
    const slot = slots[modulo(index, slots.length)]
    if (slot.index !== index) {
      slot.index = index
      slot.faces = 0
    }
    if (slot.faces >= SLOT_FACES) return
    setPhases(index)
    velocityMaterial.uniforms.uStormWind.value = 1
    for (const end = Math.min(SLOT_FACES, slot.faces + faces); slot.faces < end; slot.faces++)
      if (slot.faces < 6) drawFace(renderer, slot.target, snapshotPass.scene, snapshotUniforms.uFace, slot.faces, true)
      else drawFace(renderer, slot.wind, velocityPass.scene, velocityMaterial.uniforms.uFace, slot.faces - 6, false)
  }

  function bind(renderer: THREE.WebGLRenderer) {
    if (boundCanvas === renderer.domElement) return
    boundCanvas?.removeEventListener('webglcontextrestored', invalidate)
    boundCanvas?.removeEventListener('webglcontextlost', invalidate)
    boundCanvas = renderer.domElement
    boundCanvas.addEventListener('webglcontextrestored', invalidate)
    boundCanvas.addEventListener('webglcontextlost', invalidate)
    invalidate()
  }
  function ready() {
    const index = Math.floor(time / SNAPSHOT_SECONDS)
    return (
      velocityFaces === 6 &&
      [index, index + 1].every(i => {
        const slot = slots[modulo(i, slots.length)]
        return slot.index === i && slot.faces === SLOT_FACES
      })
    )
  }
  function disposeResources() {
    velocity.dispose()
    slots.forEach(s => {
      s.target.dispose()
      s.wind.dispose()
    })
    velocityMaterial.dispose()
    snapshotMaterial.dispose()
    velocityPass.geometry.dispose()
    snapshotPass.geometry.dispose()
  }
  const owner = {
    uniforms,
    prepare(renderer: THREE.WebGLRenderer): Promise<void> {
      if (disposed) return Promise.reject(new Error('Weather disposed'))
      if (renderer.getContext().isContextLost()) return Promise.reject(new Error('Weather context lost'))
      if (pending) return pending
      bind(renderer)
      if (ready()) return Promise.resolve()
      const steps = (preparation = createFramePreparation())
      const run = async () => {
        await steps.step(() => compileForTarget(renderer, velocity, velocityPass.scene, camera))
        await steps.step(() => compileForTarget(renderer, slots[0].target, snapshotPass.scene, camera))
        while (!ready()) await steps.step(() => owner.render(renderer, 1))
      }
      pending = run().finally(() => {
        pending = undefined
        if (disposed) disposeResources()
      })
      return pending
    },
    cancel() {
      preparation?.cancel()
    },
    setTime(value: number) {
      if (Number.isFinite(value)) time = value
      ease(performance.now())
    },
    /** A live cover or storminess edit: storms ease to the new layout over a moment and the shown snapshots are drawn again. */
    restyle(nextCoverage: number, nextStorminess: number) {
      if (nextCoverage === coverage && nextStorminess === storminess) return
      const visible = (c: number) => (c <= 0 ? -1 : Math.min(1, c / 0.25))
      const reshaped = nextStorminess !== storminess || nextCoverage <= 0 !== coverage <= 0
      if (visible(nextCoverage) !== visible(coverage)) redraw()
      if (reshaped) easing = { coverage, storminess, start: performance.now(), k: 0 }
      coverage = nextCoverage
      storminess = nextStorminess
      snapshotUniforms.uClouds.value = coverage
      ease(performance.now())
    },
    /** Runs before each planet draw: completes the two shown snapshots and
     * prepares one face of the next. */
    render(renderer: THREE.WebGLRenderer, faces = SLOT_FACES) {
      if (disposed || renderer.getContext().isContextLost()) return
      bind(renderer)
      const index = Math.floor(time / SNAPSHOT_SECONDS)
      const complete = (i: number) => {
        const slot = slots[modulo(i, slots.length)]
        return slot.index === i && slot.faces === SLOT_FACES
      }
      if (velocityFaces < 6 || ![index, index + 1, index + 2].every(complete)) {
        const restore = preserveRenderTarget(renderer)
        const autoClear = renderer.autoClear
        renderer.autoClear = false
        try {
          velocityMaterial.uniforms.uStormWind.value = 0
          for (const end = Math.min(6, velocityFaces + faces); velocityFaces < end; velocityFaces++)
            drawFace(renderer, velocity, velocityPass.scene, velocityMaterial.uniforms.uFace, velocityFaces, false)
          if (velocityFaces < 6) return
          advance(renderer, index, faces)
          advance(renderer, index + 1, faces)
          advance(renderer, index + 2, 1)
        } finally {
          renderer.autoClear = autoClear
          restore()
        }
      }
      const mix = time / SNAPSHOT_SECONDS - index
      const near = slots[modulo(mix < 0.5 ? index : index + 1, 3)]
      uniforms.uWeatherA.value = slots[modulo(index, 3)].target.texture
      uniforms.uWeatherB.value = slots[modulo(index + 1, 3)].target.texture
      uniforms.uWeatherNear.value = near.target.texture
      uniforms.uWeatherVelocity.value = near.wind.texture
      uniforms.uWeatherMix.value = mix
    },
    dispose(afterSettled: () => void = () => {}) {
      disposed = true
      preparation?.cancel()
      boundCanvas?.removeEventListener('webglcontextrestored', invalidate)
      boundCanvas?.removeEventListener('webglcontextlost', invalidate)
      if (pending) return pending.then(afterSettled, afterSettled)
      disposeResources()
      afterSettled()
    },
  }
  return owner
}
