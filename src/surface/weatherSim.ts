import * as THREE from 'three'
import { seedFor } from '../generator/noise.js'
import { CYCLONE_SLOTS, cyclones } from './clouds.js'
import { surfaceNoiseLookup } from './detailNoise.js'
import { createFramePreparation } from '../framePreparation.js'
import { compileForTarget, preserveRenderTarget } from '../shaderPreparation.js'

/*
 * Simulated weather: clouds are rendered into a cube map by a few GPU passes
 * instead of evaluated per pixel every frame.
 *
 * A steady, divergence-free wind (zonal jets, curl-noise eddies, seeded
 * cyclones and a train of travelling lows) advects a seeded cloud pattern. Fronts,
 * comma tails, convective clusters and clear subtropics are sources and sinks of
 * that pattern, so they cost nothing per frame. The state is never stepped: each
 * snapshot traces every texel backwards along the wind for its age, so weather is
 * a pure function of shared time. A client that joins late, restores a lost
 * context or changes quality computes the same sky. Two advected phases restart
 * half a cycle apart and cross-fade (the flow-map trick), so the pattern never
 * winds up indefinitely.
 *
 * Weather spells ride on top. A broad seeded field, sliding through time, marks
 * regions where cloud builds, peaks and clears over several minutes while their
 * neighbours do the opposite, and carries them east so fronts sweep across. It
 * reshapes the pattern as well as moving its threshold: building air gathers
 * into merged masses and towers, clearing air keeps only streets and fragments.
 * A slow seeded swing moves the world's cover and storminess about the authored
 * values, which stay the average. Both are keyed to shared time.
 */

/** Shared seconds between snapshots; motion within one is well below a texel. */
const SNAPSHOT_SECONDS = 10
/** Seconds of shared time for one advection phase to age from 0 to 1. */
const CYCLE_SECONDS = 1800
const TRACE_STEPS = 8
const VELOCITY_SIZE = 96
/** Every tier uses one resolution so quality changes keep the same sky. */
export const WEATHER_SIZE = 384
/** Wind is stored as RGBA8 on every device: speeds within +-WIND_RANGE radians per cycle. */
const WIND_RANGE = 1.5
const LOWS_PER_HEMISPHERE = 7
/** Wall-clock milliseconds a live cover or storminess edit takes to grow or shrink the storms. */
const RESTYLE_MS = 700
export const STORM_SLOTS = CYCLONE_SLOTS + 2 * LOWS_PER_HEMISPHERE
/** Seconds for the spell field to slide one noise cell: about one spell's build and clear. */
const SPELL_SECONDS = 540
/** Seconds for the spell systems to travel once round the weather frame, eastward. */
const SPELL_TRAVEL_SECONDS = 10800
/** How far the global swing moves effective cover and storminess, as a share of the authored value. */
const SWING = 0.3

/** A seeded swing in [-1, 1] with zero mean: three slow, incommensurate waves. */
export function weatherSwing(seed: number, label: string, time: number) {
  const unit = (key: string) => seedFor(seed, `weather-swing:${label}:${key}`) / 0xffffffff
  let sum = 0
  ;[17, 31, 53].forEach((minutes, i) => {
    const period = minutes * 60 * (0.8 + 0.4 * unit(`${i}:period`))
    sum += Math.sin((time / period + unit(`${i}:phase`)) * Math.PI * 2)
  })
  return Math.max(-1, Math.min(1, sum / 2))
}

/** Factor on the authored cover now: cloudier and clearer periods. `change` scales the swing; 0 holds the authored cover. */
export function coverSwing(seed: number, time: number, change = 1) {
  return 1 + SWING * change * weatherSwing(seed, 'cover', time)
}

/** Cloud strength of each storm slot now: the global storminess swing, partly
 * in step with the cover swing, and each storm waxing and waning on its own. */
export function stormLife(seed: number, time: number, change = 1) {
  const global = Math.max(-1, Math.min(1, 0.6 * weatherSwing(seed, 'cover', time) + 0.8 * weatherSwing(seed, 'storms', time)))
  return Array.from({ length: STORM_SLOTS }, (_, i) => {
    const unit = (key: string) => seedFor(seed, `storm-life:${i}:${key}`) / 0xffffffff
    const period = (6 + 8 * unit('period')) * 60
    return Math.max(0, 1 + change * (SWING * global + 0.4 * Math.sin((time / period + unit('phase')) * Math.PI * 2)))
  })
}

/** The spell field's slide through noise space and its eastward turn at a time. */
function spellMotion(seed: number, time: number) {
  const direction = (label: string) => {
    const unit = (axis: string) => seedFor(seed, `weather-spell:${label}:${axis}`) / 0xffffffff - 0.5
    return new THREE.Vector3(unit('x'), unit('y'), unit('z')).normalize()
  }
  // The noise lattice repeats every 64 cells, so wrapping keeps the offsets precise.
  const slide = (label: string, speed: number) =>
    direction(label)
      .multiplyScalar((time / SPELL_SECONDS) * speed)
      .toArray()
      .map(v => modulo(v, 64)) as [number, number, number]
  const turn = ((time / SPELL_TRAVEL_SECONDS) % 1) * Math.PI * 2
  return { a: slide('a', 1), b: slide('b', 1.4), turn: [Math.cos(turn), Math.sin(turn)] as const }
}

/**
 * Seeded storms in the drifting weather frame: the big cyclones plus a train of
 * travelling lows along each storm track. Each is a unit centre with an angular
 * radius signed by hemisphere, and a strength (spin and cloud). Unused slots
 * have radius 0.
 */
export function weatherStorms(seed: number, coverage: number, storminess = 1) {
  const centres = cyclones(seed, coverage, storminess).map(c => [...c] as [number, number, number, number])
  const strength: number[] = centres.map(c => (c[3] === 0 ? 0 : 1))
  const unit = (label: string) => seedFor(seed, `weather-low:${label}`) / 0xffffffff
  for (const hemisphere of [1, -1])
    for (let cell = 0; cell < LOWS_PER_HEMISPHERE; cell++) {
      const key = `${hemisphere}:${cell}`,
        quiet = unit(`${key}:quiet`)
      if (coverage <= 0 || quiet < 0.2) {
        centres.push([0, 1, 0, 0])
        strength.push(0)
        continue
      }
      const longitude = ((cell + 0.2 + unit(`${key}:longitude`) * 0.6) / LOWS_PER_HEMISPHERE) * Math.PI * 2
      const latitude = hemisphere * (0.74 + unit(`${key}:latitude`) * 0.26)
      const radius = (0.1 + 0.07 * quiet) * hemisphere
      centres.push([Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude), radius])
      strength.push(0.6)
    }
  return { centres, strength }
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
uniform float uStormStrength[${STORM_SLOTS}];
float sq(float x) { return x*x; }`

/** Wind in radians per cycle. Tangent and divergence-free by construction:
 * zonal rotation about the axis, the surface curl of a noise stream function,
 * and rotation about each storm centre with a falloff that depends only on
 * distance from that centre. */
const velocityFragment = /* glsl */ `
${surfaceNoiseLookup}
${faceDirection}
${storms}
uniform vec3 uCloudSeed;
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
    if(radius<=0.0) continue;
    float d2=2.0*max(0.0,1.0-dot(w,storm.xyz))/(radius*radius);
    // Fast core, slow skirt: the shear winds the pattern into spiral arms.
    float spin=sign(storm.w)*uStormStrength[i]*(4.0*exp(-d2*1.2)+0.8*exp(-d2*0.25));
    v+=spin*cross(storm.xyz,w);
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
uniform float uStormLife[${STORM_SLOTS}];
uniform vec3 uSpellA, uSpellB;
uniform vec2 uSpellTurn;
uniform float uChange;
const mat3 TURN=mat3(0.0,0.8,0.6,-0.8,0.36,-0.48,-0.6,-0.48,0.64);
float octave(vec3 p, float frequency) {
  float fade=1.0-smoothstep(0.18,0.65,uFootprint*frequency);
  return (terrainNoise(p*frequency)-0.5)*fade;
}
vec3 wind(vec3 w) {
  return (textureLod(uVelocity,w,0.0).xyz*2.0-1.0)*${WIND_RANGE.toFixed(1)};
}
vec3 trace(vec3 w, float age) {
  float dt=age/${TRACE_STEPS.toFixed(1)};
  for(int i=0;i<${TRACE_STEPS};i++) {
    vec3 mid=normalize(w-wind(w)*dt*0.5);
    w=normalize(w-wind(mid)*dt);
  }
  return w;
}
/** Regional spells, -1 clearing to 1 overcast: two broad noise layers sliding
 * through time, turned east as a whole. Cells span thousands of kilometres. */
float spells(vec3 w) {
  vec3 r=vec3(w.x*uSpellTurn.x+w.z*uSpellTurn.y,w.y,-w.x*uSpellTurn.y+w.z*uSpellTurn.x);
  float a=terrainNoise(vec3(r.x,r.y*1.3,r.z)*1.6+uCloudSeed*0.13+uSpellA)-0.5;
  float b=terrainNoise(TURN*r*2.7-uCloudSeed*0.29+uSpellB)-0.5;
  return clamp((a+0.5*b)*3.6,-1.0,1.0);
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
    float radius=abs(centre.w),strength=uStormStrength[i]*uStormLife[i];
    if(radius<=0.0) continue;
    float facing=dot(w,centre.xyz);
    if(facing<0.3) continue;
    float hemisphere=sign(centre.w);
    float d2=2.0*(1.0-facing)/(radius*radius);
    vec3 east=normalize(cross(vec3(0.0,1.0,0.0),centre.xyz)),north=cross(centre.xyz,east);
    // Storm-local coordinates in radii: x east, y poleward in either hemisphere.
    vec2 local=vec2(dot(w,east),dot(w,north)*hemisphere)/radius;
    float v=local.y,line=0.7+0.42*v-0.05*v*v,width=0.22+0.06*abs(v);
    // Lows' tails fade before they cross the equator.
    float reachTail=strength<1.0?smoothstep(0.02,0.25,abs(w.y)):1.0;
    front=max(front,exp(-sq((local.x-line)/width))*smoothstep(1.0,-0.2,v)*smoothstep(-4.5,-2.0,v)
      *smoothstep(0.3,0.7,facing)*reachTail);
    if(d2>14.0) continue;
    float d=sqrt(d2),reach=exp(-d2*0.45)*smoothstep(14.0,9.0,d2);
    float angle=atan(dot(w,north),dot(w,east));
    float spiral=0.5+0.5*cos(2.0*angle+hemisphere*5.5*log(d+0.08));
    arms=max(arms,reach*(spiral-0.45)*smoothstep(0.3,0.9,d)*strength);
    storm=max(storm,reach*strength);
    // A soft-edged eye: a hard one prints the texel grid when magnified.
    eye=max(eye,exp(-d2*60.0)*strength*strength);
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
  vec3 wa=uWeights.x>0.0?trace(w,uPhaseA.w):w,wb=uWeights.y>0.0?trace(w,uPhaseB.w):w;
  vec4 a=uWeights.x>0.0?pattern(wa,uPhaseA.xyz):vec4(0.0);
  vec4 b=uWeights.y>0.0?pattern(wb,uPhaseB.xyz):vec4(0.0);
  // Variance-preserving blend: contrast does not dip mid cross-fade.
  vec4 s=(a*uWeights.x+b*uWeights.y)/max(length(uWeights),1e-3);
  // Spells ride the wind too, so storms wind them in and jets shear their fronts.
  // Changing weather scales the spells; 0 is the steady pattern and skips their noise.
  float spell=uChange>0.0?clamp((spells(wa)*uWeights.x+spells(wb)*uWeights.y)*uChange,-1.0,1.0):0.0;
  float build=max(spell,0.0),clear=max(-spell,0.0);
  vec4 shapes=stormShapes(w);
  float latitude=abs(w.y),cover=smoothstep(0.0,0.25,uClouds);
  float fronts=s.z*exp(-sq((latitude-0.62)/0.17));
  float itcz=exp(-sq(w.y/0.11));
  // Building air merges into broad masses and towers; clearing air thins to
  // streets with ragged edges, then breaks up.
  // Fronts: a band of ridged cloud along each boundary between spells.
  float boundary=exp(-sq(spell*3.5))*(0.4+s.z*2.0)*min(uChange,1.0);
  float weather=0.5+s.x*(1.0+0.8*clear)+s.y*0.26*(1.0+1.6*build-0.7*clear)+(spell*0.07+boundary*0.05)*cover
    +zonal(latitude)*1.6*cover+shapes.x*0.1+shapes.z*0.4-shapes.y*0.4
    +(fronts*0.18*(1.0+build)+shapes.w*0.4)*cover+s.w*(itcz+build*0.5)*cover*0.45;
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
uniform float uWeatherMix, uCloudSwing;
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
 * Owns the wind and a ring of three snapshots. The two around the current time
 * are shown; the next one is drawn one cube face per frame ahead of need, so
 * steady play never renders a whole snapshot in one frame.
 */
export function createWeatherSim(options: {
  seed: number
  coverage: number
  storminess: number
  /** How much spells and storms come and go: 0 steady, 1 as designed. */
  change: number
  cloudSeed: THREE.Vector3
  noise: THREE.Texture
}) {
  const { seed } = options
  const camera = new THREE.OrthographicCamera()
  let layout = weatherStorms(seed, options.coverage, options.storminess),
    coverage = options.coverage,
    storminess = options.storminess
  const stormUniforms = {
    uStorms: { value: layout.centres.map(c => new THREE.Vector4(...c)) },
    uStormStrength: { value: [...layout.strength] },
  }
  /** A live edit in progress: storms ease from these radii and strengths to the layout's. */
  let easing: { from: THREE.Vector4[]; strength: number[]; start: number } | undefined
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
  const slots = [0, 1, 2].map(() => ({ target: target(WEATHER_SIZE, THREE.RedFormat, true), index: Number.NaN, faces: 0 }))
  const velocityMaterial = new THREE.ShaderMaterial({
    vertexShader: fullScreen,
    fragmentShader: velocityFragment,
    uniforms: {
      ...stormUniforms,
      uSurfaceNoise: { value: options.noise },
      uCloudSeed: { value: options.cloudSeed },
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
    uStormLife: { value: stormLife(seed, 0, options.change) },
    uChange: { value: options.change },
    uSpellA: { value: new THREE.Vector3() },
    uSpellB: { value: new THREE.Vector3() },
    uSpellTurn: { value: new THREE.Vector2(1, 0) },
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
    uWeatherVelocity: { value: velocity.texture as THREE.Texture },
    uWeatherA: { value: slots[0].target.texture as THREE.Texture },
    uWeatherB: { value: slots[1].target.texture as THREE.Texture },
    uWeatherNear: { value: slots[0].target.texture as THREE.Texture },
    uWeatherMix: { value: 0 },
    /** Factor on the authored cover now; the surface threshold reads it. */
    uCloudSwing: { value: 1 },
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
  /** Moves the storms one step along a live edit. Slots keep their seeded centres, so storms grow and shrink in place. */
  function ease(now: number) {
    if (!easing) return
    const t = Math.min(1, (now - easing.start) / RESTYLE_MS),
      k = t * t * (3 - 2 * t)
    stormUniforms.uStorms.value.forEach((storm, i) => {
      const from = easing!.from[i],
        to = layout.centres[i]
      // A storm that appears or vanishes grows from, or shrinks to, the centre it has on the other side.
      const centre = from.w === 0 ? to : to[3] === 0 ? from.toArray() : to
      storm.set(centre[0], centre[1], centre[2], from.w + (to[3] - from.w) * k)
      stormUniforms.uStormStrength.value[i] = easing!.strength[i] + (layout.strength[i] - easing!.strength[i]) * k
    })
    redraw()
    if (t >= 1) easing = undefined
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
    // Spells and storm lives at the snapshot's own time.
    const at = index * SNAPSHOT_SECONDS,
      spell = spellMotion(seed, at)
    snapshotUniforms.uStormLife.value = stormLife(seed, at, snapshotUniforms.uChange.value)
    snapshotUniforms.uSpellA.value.fromArray(spell.a)
    snapshotUniforms.uSpellB.value.fromArray(spell.b)
    snapshotUniforms.uSpellTurn.value.fromArray(spell.turn)
  }

  /** Draws up to `faces` remaining faces of the snapshot for `index`. */
  function advance(renderer: THREE.WebGLRenderer, index: number, faces: number) {
    const slot = slots[modulo(index, slots.length)]
    if (slot.index !== index) {
      slot.index = index
      slot.faces = 0
    }
    if (slot.faces >= 6) return
    setPhases(index)
    for (const end = Math.min(6, slot.faces + faces); slot.faces < end; slot.faces++)
      drawFace(renderer, slot.target, snapshotPass.scene, snapshotUniforms.uFace, slot.faces, true)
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
        return slot.index === i && slot.faces === 6
      })
    )
  }
  function disposeResources() {
    velocity.dispose()
    slots.forEach(s => s.target.dispose())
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
      uniforms.uCloudSwing.value = coverSwing(seed, time, snapshotUniforms.uChange.value)
      ease(performance.now())
    },
    /** A live cover, storminess or changing-weather edit: storms ease to the new layout over a moment and the shown snapshots are drawn again. */
    restyle(nextCoverage: number, nextStorminess: number, nextChange: number) {
      if (nextChange !== snapshotUniforms.uChange.value) {
        // Spells and storm lives are drawn into the snapshots; the cover swing follows on the next update.
        snapshotUniforms.uChange.value = nextChange
        uniforms.uCloudSwing.value = coverSwing(seed, time, nextChange)
        redraw()
      }
      if (nextCoverage === coverage && nextStorminess === storminess) return
      const visible = (c: number) => (c <= 0 ? -1 : Math.min(1, c / 0.25))
      const reshaped = nextStorminess !== storminess || nextCoverage <= 0 !== coverage <= 0
      if (visible(nextCoverage) !== visible(coverage)) redraw()
      coverage = nextCoverage
      storminess = nextStorminess
      snapshotUniforms.uClouds.value = coverage
      if (!reshaped) return
      layout = weatherStorms(seed, coverage, storminess)
      easing = {
        from: stormUniforms.uStorms.value.map(v => v.clone()),
        strength: [...stormUniforms.uStormStrength.value],
        start: performance.now(),
      }
      ease(easing.start)
    },
    /** Runs before each planet draw: completes the two shown snapshots and
     * prepares one face of the next. */
    render(renderer: THREE.WebGLRenderer, faces = 6) {
      if (disposed || renderer.getContext().isContextLost()) return
      bind(renderer)
      const index = Math.floor(time / SNAPSHOT_SECONDS)
      const complete = (i: number) => {
        const slot = slots[modulo(i, slots.length)]
        return slot.index === i && slot.faces === 6
      }
      if (velocityFaces < 6 || ![index, index + 1, index + 2].every(complete)) {
        const restore = preserveRenderTarget(renderer)
        const autoClear = renderer.autoClear
        renderer.autoClear = false
        try {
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
      uniforms.uWeatherA.value = slots[modulo(index, 3)].target.texture
      uniforms.uWeatherB.value = slots[modulo(index + 1, 3)].target.texture
      uniforms.uWeatherNear.value = mix < 0.5 ? uniforms.uWeatherA.value : uniforms.uWeatherB.value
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
