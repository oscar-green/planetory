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
 * A steady, divergence-free wind (zonal jets and curl-noise eddies) advects a
 * seeded cloud pattern. Fronts, comma tails, convective clusters and clear
 * subtropics are sources and sinks of that pattern, so they cost nothing per
 * frame. The state is never stepped: each snapshot traces every texel backwards
 * along the wind for its age, so weather is a pure function of shared time. A
 * client that joins late, restores a lost context or changes quality computes
 * the same sky. Two advected phases restart half a cycle apart and cross-fade
 * (the flow-map trick), so the pattern never winds up indefinitely.
 *
 * Storms live on a seeded schedule of clock time (weatherStorms): born as a
 * cluster of towers, organised into a spiral, carried along a track and filled
 * in, then reborn elsewhere. Their motion is not traced. Each snapshot turns the
 * pattern about every storm by the spin it has wound since the phase began and
 * carries the storm's core back along its track, which is exact for a lone
 * storm. A dead storm's swirl dissolves into the plain pattern.
 *
 * Weather spells ride on top. A broad seeded field, sliding through time, marks
 * regions where cloud builds, peaks and clears over several minutes while their
 * neighbours do the opposite. It rides the local wind and reshapes the
 * pattern as well as moving its threshold: building air gathers
 * into merged masses and towers, clearing air keeps only streets and fragments.
 * A slow seeded swing moves the world's cover and storminess about the authored
 * values, which stay the average. Both are keyed to shared time.
 */

/** Shared seconds between snapshots; motion within one is well below a texel. */
const SNAPSHOT_SECONDS = 10
/** Seconds of shared time for one advection phase to age from 0 to 1. */
export const CYCLE_SECONDS = 1800
/** Give the wind time to carry an edge before its replacement takes over.
 * At 3x playback the two fine traces now trade places over a minute. */
const DETAIL_SECONDS = 360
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
/** Over this part of its life (1 when filled in) a dead storm's swirl dissolves into the plain pattern. */
const DISSOLVE = [0.75, 1.1] as const
/** Clock seconds at full strength that wind a storm as far as the steady wind winds in one cycle. */
const SPIN_SECONDS = 400
/** Lows spin and cloud less than tropical cyclones. */
const LOW_STRENGTH = 0.6
/** Broad patches evolve slowly enough for the wind to move their fronts. */
const SPELL_SECONDS = 2160
/** How far the global swing moves effective cover and storminess, as a share of the authored value. */
const SWING = 0.3

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}
/**
 * Earth-like lower-troposphere winds relative to the ground. Smooth fit to
 * hemispherically averaged NCEP/NCAR 850 hPa zonal means (1991–2020).
 * Each step adds radians per cycle over a range of |sin latitude|. The turn
 * about +Y supplies the cos(latitude) taper at the poles. See internals/cloud-circulation.md.
 */
const EQUATOR = -0.035
const WIND_STEPS = [
  [0, 0.26, -0.009], // strongest trades near 15°
  [0.285, 0.815, 0.184], // reverse near 27°, peak westerlies near 50°
  [0.824, 0.974, -0.17], // weak, variable polar flow
] as const
const WIND_SPEEDUP = 3 // Make relative motion legible at planet scale.
export const EDDY_GAIN = 0.055

/** CPU blueprint and GPU bake use the same smooth transitions. */
export function zonalDrift(y: number) {
  let rate = EQUATOR
  for (const [lo, hi, delta] of WIND_STEPS) rate += delta * smooth(lo, hi, Math.abs(y))
  return rate * WIND_SPEEDUP
}

const zonalGLSL = WIND_STEPS.map(([lo, hi, delta]) => `jets+=${delta}*smoothstep(${lo.toFixed(3)},${hi.toFixed(3)},x);`).join('\n  ')

/** Trace age, noise offset and weight for two small-scale patterns. Renew
 * each offset at zero weight. Unit-length weights keep contrast steady. */
export function detailFlow(time: number) {
  const phase = time / DETAIL_SECONDS
  const cycleA = Math.floor(phase),
    cycleB = Math.floor(phase + 0.5)
  const a = phase - cycleA,
    b = phase + 0.5 - cycleB
  const scale = DETAIL_SECONDS / CYCLE_SECONDS
  const angle = (smooth(0, 1, Math.abs(2 * a - 1)) * Math.PI) / 2
  // Stagger the samples in the repeating 64-cell noise lattice.
  const offset = (cycle: number) => (cycle * 17.31) % 64
  return {
    a: [(a - 0.5) * scale, offset(cycleA), Math.cos(angle)],
    b: [(b - 0.5) * scale, offset(cycleB + 0.5), Math.sin(angle)],
  }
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
/** Planet-local direction at latitude and eastward angle (east is cross(up, w), as in the wind). */
const direction = (latitude: number, east: number): [number, number, number] => [
  Math.cos(latitude) * Math.cos(east),
  Math.sin(latitude),
  -Math.cos(latitude) * Math.sin(east),
]
type Vec3 = readonly [number, number, number]
/** Axis times angle of the rotation taking unit `from` to unit `to`. */
function turnBetween(from: Vec3, to: Vec3): [number, number, number] {
  const axis = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]]
  const sine = Math.hypot(axis[0], axis[1], axis[2])
  if (sine < 1e-9) return [0, 0, 0]
  const angle = Math.atan2(sine, from[0] * to[0] + from[1] * to[1] + from[2] * to[2])
  return [(axis[0] / sine) * angle, (axis[1] / sine) * angle, (axis[2] / sine) * angle]
}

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

/** Factor on every storm's cloud now: the global storminess swing, partly in
 * step with the cover swing. Each storm's own life comes from weatherStorms. */
export function stormSwing(seed: number, time: number, change = 1) {
  const global = Math.max(-1, Math.min(1, 0.6 * weatherSwing(seed, 'cover', time) + 0.8 * weatherSwing(seed, 'storms', time)))
  return Math.max(0, 1 + change * SWING * global)
}

/** Slow evolution in noise space. The traced wind already transports the spells. */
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
  return { a: slide('a', 1), b: slide('b', 1.4) }
}

/** The steady layout: the big cyclones plus a train of lows along each storm
 * track, fixed relative to the surface. Unused slots have radius 0. */
function steadyStorms(seed: number, coverage: number, storminess: number) {
  const centres = cyclones(seed, coverage, storminess).map(c => [...c] as [number, number, number, number])
  const unit = (label: string) => seedFor(seed, `weather-low:${label}`) / 0xffffffff
  for (const hemisphere of [1, -1])
    for (let cell = 0; cell < LOWS_PER_HEMISPHERE; cell++) {
      const key = `${hemisphere}:${cell}`,
        quiet = unit(`${key}:quiet`)
      if (coverage <= 0 || quiet < 0.2) {
        centres.push([0, 1, 0, 0])
        continue
      }
      const longitude = ((cell + 0.2 + unit(`${key}:longitude`) * 0.6) / LOWS_PER_HEMISPHERE) * Math.PI * 2
      const latitude = hemisphere * (0.74 + unit(`${key}:latitude`) * 0.26)
      const radius = (0.1 + 0.07 * quiet) * hemisphere
      centres.push([Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude), radius])
    }
  return centres
}

/**
 * Seeded storms relative to the surface at clock `time`. `change` (0 to
 * 2) is the share of slots whose storms live and die; the rest hold the steady
 * layout. Above 1, lives get more dramatic: longer tracks, bigger storms,
 * slightly tighter winding and a few more lows.
 *
 * A living slot hosts one storm at a time: it is born at a seeded point, spins
 * up, matures, travels along its track and fills in, then after a calm spell
 * the next one is born elsewhere. Tropical cyclones form at low latitude, head
 * west and recurve poleward; lows run east along the storm tracks. Storminess
 * sets how many slots are active and how big their storms grow.
 *
 * Each storm is a unit centre with an angular radius signed by hemisphere, a
 * strength (spin and cloud) and its life: x is its envelope (0 to 1), y and z
 * the spin it has wound into each advected phase since that phase started at
 * `phaseStarts`, w how far its spiral arms have turned. `carry` holds, per
 * phase, the turn (axis times angle) back to where the storm was when that
 * phase started, and `dissolve` how much of a dead storm's swirl is left.
 * Unused slots have radius 0.
 */
export function weatherStorms(
  seed: number,
  coverage: number,
  storminess = 1,
  time = 0,
  phaseStarts: readonly [number, number] = [time, time],
  change = 1,
) {
  const centres: [number, number, number, number][] = []
  const strength: number[] = [],
    life: [number, number, number, number][] = [],
    carry: [Vec3, Vec3][] = [],
    dissolve: number[] = []
  const steady = steadyStorms(seed, coverage, storminess)
  const drama = Math.min(1, Math.max(0, change - 1))
  const cycloneUnit = (label: string) => seedFor(seed, `cyclone:${label}`) / 0xffffffff
  const cycloneCount = Math.min(CYCLONE_SLOTS, 1 + Math.floor(cycloneUnit('count') * CYCLONE_SLOTS) + (storminess > 1 ? 1 : 0))
  for (let slot = 0; slot < STORM_SLOTS; slot++) {
    const unit = (label: string) => seedFor(seed, `storm-life:${slot}:${label}`) / 0xffffffff
    const tropical = slot < CYCLONE_SLOTS,
      scale = tropical ? 1 : LOW_STRENGTH
    carry.push([
      [0, 0, 0],
      [0, 0, 0],
    ])
    dissolve.push(1)
    if (unit('rank') >= change) {
      // Steady: wound at a constant rate since each phase began, as the traced wind did.
      const centre = steady[slot],
        on = centre[3] === 0 ? 0 : 1
      centres.push(centre)
      strength.push(on * scale)
      life.push([on, ...phaseStarts.map(start => (on * scale * (time - start)) / CYCLE_SECONDS), 1.2] as [number, number, number, number])
      continue
    }
    const active = tropical ? slot < cycloneCount : unit('quiet') * storminess * (1 + 0.5 * drama) >= 0.2
    if (coverage <= 0 || storminess <= 0 || !active) {
      centres.push([0, 1, 0, 0])
      strength.push(0)
      life.push([0, 0, 0, 0])
      continue
    }
    const period = (tropical ? CYCLONE_GENERATION : LOW_GENERATION) * (0.8 + 0.4 * unit('period')),
      offset = unit('offset')
    const generation = Math.floor(time / period + offset),
      birth = (generation - offset) * period,
      lifetime = period * (1 - CALM)
    const born = (label: string) => seedFor(seed, `storm-life:${slot}:${generation}:${label}`) / 0xffffffff
    const reach = 1 + 0.6 * drama,
      hemisphere = tropical ? (born('hemisphere') < 0.5 ? -1 : 1) : slot - CYCLONE_SLOTS < LOWS_PER_HEMISPHERE ? 1 : -1
    /** Where the storm is at life v; it stops where it filled in. */
    const at = (v: number) => {
      const u = Math.min(1, Math.max(0, v))
      if (tropical) {
        // West with the trades, then recurving poleward and east.
        const west = (0.3 + 0.2 * born('west')) * reach
        return direction(
          hemisphere * (0.14 + 0.16 * born('latitude') + (0.25 + 0.12 * born('poleward')) * reach * u * u),
          born('longitude') * Math.PI * 2 + west * (-u + 0.93 * u * u * u),
        )
      }
      // East along the storm track, edging poleward.
      const cell = (slot - CYCLONE_SLOTS) % LOWS_PER_HEMISPHERE
      return direction(
        hemisphere * (0.68 + 0.2 * born('latitude') + 0.08 * u),
        ((cell + 0.2 + born('longitude') * 0.6) / LOWS_PER_HEMISPHERE) * Math.PI * 2 + (0.25 + 0.2 * born('east')) * reach * u,
      )
    }
    const v = (time - birth) / lifetime,
      now = at(v)
    let radius = tropical ? (0.12 + born('radius') * 0.1) * storminess : (0.1 + 0.07 * born('radius')) * (0.5 + 0.5 * storminess)
    // Small at birth, broadening as it fills in.
    radius *= (1 + 0.15 * drama) * (0.55 + 0.45 * smooth(0, 0.35, v) + 0.25 * smooth(0.6, 1, v))
    const winding = (tropical ? 1 : 0.9) * (1 + 0.2 * drama)
    // Spin wound and distance travelled since each phase started (or the storm was born).
    const since = (start: number) => (start - birth) / lifetime
    const spin = (start: number) => ((wound(v) - wound(since(start))) * lifetime * winding) / SPIN_SECONDS
    centres.push([...now, radius * hemisphere])
    strength.push(envelope(v) * scale)
    life.push([envelope(v), spin(phaseStarts[0]), spin(phaseStarts[1]), (wound(v) * lifetime * winding * 2) / SPIN_SECONDS])
    carry[slot] = [turnBetween(now, at(since(phaseStarts[0]))), turnBetween(now, at(since(phaseStarts[1])))]
    dissolve[slot] = 1 - smooth(DISSOLVE[0], DISSOLVE[1], v)
  }
  return { centres, strength, life, carry, dissolve }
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
  float jets=${EQUATOR};
  ${zonalGLSL}
  vec3 v=jets*${WIND_SPEEDUP.toFixed(1)}*cross(vec3(0.0,1.0,0.0),w);
  float h=0.02;
  vec3 g=vec3(stream(w+vec3(h,0.0,0.0))-stream(w-vec3(h,0.0,0.0)),
              stream(w+vec3(0.0,h,0.0))-stream(w-vec3(0.0,h,0.0)),
              stream(w+vec3(0.0,0.0,h))-stream(w-vec3(0.0,0.0,h)))/(2.0*h);
  v+=cross(w,g)*${EDDY_GAIN};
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
export const snapshotFragment = /* glsl */ `
${surfaceNoiseLookup}
${faceDirection}
${storms}
uniform samplerCube uVelocity;
uniform vec3 uCloudSeed;
uniform float uClouds, uFootprint;
uniform vec4 uPhaseA, uPhaseB;
uniform vec2 uWeights;
// Per storm and phase: the turn back along its track (axis times angle); w of
// phase A's is how much of a dead storm's swirl is left (1 while it lives).
uniform vec4 uStormCarry[${2 * STORM_SLOTS}];
uniform float uStormSwing;
uniform bool uDissolving;
uniform vec3 uSpellA, uSpellB;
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
vec3 rotateAbout(vec3 v, vec3 k, float angle) {
  float c=cos(angle),s=sin(angle);
  return v*c+cross(k,v)*s+k*dot(k,v)*(1.0-c);
}
/** Back to where each storm's cloud was when the phase began: turned back by
 * the spin the storm has wound since, then carried back along its track with
 * its core. The two traces agree for live storms. The background trace sheds
 * a fading storm first, then the foreground trace releases its last swirl. */
vec3 stormTrace(vec3 w, int phase, bool dying) {
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 storm=uStorms[i];
    float radius=abs(storm.w);
    float turns=phase==0?uStormLife[i].y:uStormLife[i].z;
    vec3 carry=uStormCarry[phase==0?i:i+${STORM_SLOTS}].xyz;
    if(radius<=0.0) continue;
    // A neighbouring storm can already be blending the two traces. Neither
    // trace may switch abruptly when this storm starts or finishes fading.
    float remaining=uStormCarry[i].w;
    float strength=dying?smoothstep(0.0,0.25,remaining):smoothstep(0.75,1.0,remaining);
    if(strength<=0.0) continue;
    float d2=2.0*max(0.0,1.0-dot(w,storm.xyz))/(radius*radius);
    if(d2>=20.0) continue;
    // Even a small step in the sample position can cut a line across a front.
    // Bring both rotation and translation to zero before skipping the storm.
    float influence=strength*(1.0-smoothstep(12.0,20.0,d2));
    w=rotateAbout(w,storm.xyz,-sign(storm.w)*stormSpin(d2)*turns*influence);
    float travelled=length(carry);
    if(travelled>0.0) w=rotateAbout(w,carry/travelled,travelled*exp(-d2*0.35)*influence);
  }
  return w;
}
/** How much of a dissolving storm's swirl is left here: 1 away from them. */
float dissolving(vec3 w) {
  float left=1.0;
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 storm=uStorms[i];
    float radius=abs(storm.w);
    if(radius<=0.0||uStormCarry[i].w>=1.0) continue;
    // The blend also affects neighbouring swirls. A hard radius here cuts
    // through the other storm even when this storm's own wind is negligible.
    float d2=2.0*max(0.0,1.0-dot(w,storm.xyz))/(radius*radius);
    left=min(left,mix(uStormCarry[i].w,1.0,smoothstep(4.0,16.0,d2)));
  }
  return left;
}
/** Regional spells, -1 clearing to 1 overcast: two broad noise layers sliding
 * through time at the traced positions. Cells span thousands of kilometres. */
float spells(vec3 r) {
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
/** One phase of the pattern and its regional weather. Near a dying storm
 * the swirled and plain patterns cross-fade. */
vec4 phasePattern(vec3 w, int phase, float left, out float spell) {
  vec4 at=phase==0?uPhaseA:uPhaseB;
  vec3 from=trace(stormTrace(w,phase,true),at.w);
  vec4 swirled=pattern(from,at.xyz);
  spell=uChange>0.0?spells(from):0.0;
  if(left>=1.0) return swirled;
  // Fade the broad weather and the fine pattern together. Otherwise a
  // storm still bends the fronts until the instant its slot is reused.
  vec3 plain=trace(stormTrace(w,phase,false),at.w);
  if(uChange>0.0) spell=mix(spells(plain),spell,left);
  return mix(pattern(plain,at.xyz),swirled,left);
}
/** Storm influence: spiral arms, thickening, a clear eye, the comma tail of a
 * cold front trailing equatorward and bending west, and the scattered towers
 * of a storm that has not organised yet. */
vec4 stormShapes(vec3 w, out float towers) {
  float storm=0.0,eye=0.0,arms=0.0,front=0.0;
  towers=0.0;
  for(int i=0;i<${STORM_SLOTS};i++) {
    vec4 centre=uStorms[i];
    float radius=abs(centre.w),strength=stormStrength(i)*uStormSwing,grown=uStormLife[i].x;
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
    // A young cyclone is a cluster of towers; as its arms wind up a dense
    // overcast gathers round the core. A low stays a comma.
    float organised=smoothstep(0.15,0.7,uStormLife[i].w);
    if(i<${CYCLONE_SLOTS}) towers=max(towers,reach*strength*(1.0-organised));
    storm=max(storm,reach*strength+(i<${CYCLONE_SLOTS}?2.0*exp(-d2*2.2)*strength*organised:0.0));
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
  float left=uDissolving?dissolving(w):1.0;
  float spellA=0.0,spellB=0.0;
  vec4 a=uWeights.x>0.0?phasePattern(w,0,left,spellA):vec4(0.0);
  vec4 b=uWeights.y>0.0?phasePattern(w,1,left,spellB):vec4(0.0);
  // Variance-preserving blend: contrast does not dip mid cross-fade.
  vec4 s=(a*uWeights.x+b*uWeights.y)/max(length(uWeights),1e-3);
  // Spells ride the wind too, so storms wind them in and jets shear their fronts.
  // Changing weather scales the spells; 0 is the steady pattern and skips their noise.
  float spell=clamp(dot(vec2(spellA,spellB),uWeights)*uChange,-1.0,1.0);
  float build=max(spell,0.0),clear=max(-spell,0.0);
  float towers;
  vec4 shapes=stormShapes(w,towers);
  float latitude=abs(w.y),cover=smoothstep(0.0,0.25,uClouds);
  float fronts=s.z*exp(-sq((latitude-0.62)/0.17));
  float itcz=exp(-sq(w.y/0.11));
  // Building air merges into broad masses and towers; clearing air thins to
  // streets with ragged edges, then breaks up.
  // Fronts: a band of ridged cloud along each boundary between spells.
  float boundary=exp(-sq(spell*3.5))*(0.4+s.z*2.0)*min(uChange,1.0);
  float weather=0.5+s.x*(1.0+0.8*clear)+s.y*0.26*(1.0+1.6*build-0.7*clear)+(spell*0.07+boundary*0.05)*cover
    +zonal(latitude)*1.6*cover+shapes.x*0.1+shapes.z*0.4-shapes.y*0.4
    +(fronts*0.18*(1.0+build)+shapes.w*0.4)*cover+s.w*(itcz+build*0.5+towers*1.6)*cover*0.45+towers*0.06;
  gl_FragColor=vec4(weather,0.0,0.0,1.0);
}`

/**
 * Surface side. All reads are planet-local. Declares weatherField (the blended snapshots), weatherNear (the same
 * blend at a coarser mip, for smooth lighting and shadow reads) and weatherWind.
 * Everything blends the two snapshots around the clock time: switching to the
 * nearer one halfway would pop lighting, shadows and sea roughness once per snapshot.
 */
export const weatherSimSampling = /* glsl */ `
uniform float uClouds;
uniform vec2 uSkyDrift;
uniform vec3 uDetailA, uDetailB;
uniform vec3 uCloudSeed, uCloudEvolution;
uniform samplerCube uWeatherA, uWeatherB, uWeatherVelocity, uWeatherVelocityB;
uniform float uWeatherMix, uCloudSwing;
const float WEATHER_TEXEL=${((Math.PI / 2 / WEATHER_SIZE) * 1.15).toFixed(6)};
// The same decoded wind drives cloud advection and ocean roughness.
vec3 weatherWind(vec3 w) {
  vec3 wind=mix(textureLod(uWeatherVelocity,w,0.0).xyz,textureLod(uWeatherVelocityB,w,0.0).xyz,uWeatherMix);
  return (wind*2.0-1.0)*${WIND_RANGE.toFixed(1)};
}
float weatherField(vec3 w) {
  return mix(texture(uWeatherA,w).r,texture(uWeatherB,w).r,uWeatherMix);
}
float weatherNear(vec3 w, float lod) {
  return mix(textureLod(uWeatherA,w,lod).r,textureLod(uWeatherB,w,lod).r,uWeatherMix);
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
  /** How much spells and storms come and go: 0 steady, 1 as designed. */
  change: number
  cloudSeed: THREE.Vector3
  noise: THREE.Texture
}) {
  const { seed } = options
  const camera = new THREE.OrthographicCamera()
  let coverage = options.coverage,
    storminess = options.storminess,
    change = options.change
  const stormUniforms = {
    uStorms: { value: Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4()) },
    uStormLife: { value: Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4()) },
  }
  /** A live edit in progress: storms ease from the old cover, storminess and change to the new over a moment. */
  let easing: { coverage: number; storminess: number; change: number; start: number; k: number } | undefined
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
    uStormCarry: { value: Array.from({ length: 2 * STORM_SLOTS }, () => new THREE.Vector4()) },
    uStormSwing: { value: 1 },
    uDissolving: { value: false },
    uChange: { value: options.change },
    uSpellA: { value: new THREE.Vector3() },
    uSpellB: { value: new THREE.Vector3() },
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
    uWeatherVelocityB: { value: slots[1].wind.texture as THREE.Texture },
    uWeatherA: { value: slots[0].target.texture as THREE.Texture },
    uWeatherB: { value: slots[1].target.texture as THREE.Texture },
    uWeatherMix: { value: 0 },
    uDetailA: { value: new THREE.Vector3().fromArray(detailFlow(0).a) },
    uDetailB: { value: new THREE.Vector3().fromArray(detailFlow(0).b) },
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
  /** Moves a live edit along. */
  function ease(now: number) {
    if (!easing) return
    const t = Math.min(1, (now - easing.start) / RESTYLE_MS)
    easing.k = t * t * (3 - 2 * t)
    redraw()
    if (t >= 1) easing = undefined
  }
  /** Places the storms as they are at a snapshot's time, wound into its two
   * phases. During a live edit a storm that keeps its place grows or shrinks
   * there; one that moves shrinks away and grows again at its new place. */
  function placeStorms(at: number, phaseStarts: readonly [number, number]) {
    const to = weatherStorms(seed, coverage, storminess, at, phaseStarts, change)
    const from = easing && weatherStorms(seed, easing.coverage, easing.storminess, at, phaseStarts, easing.change)
    const k = easing?.k ?? 1
    const carry = snapshotUniforms.uStormCarry.value
    let dissolving = false
    const old = from ?? to
    stormUniforms.uStorms.value.forEach((storm, i) => {
      const a = old.centres[i],
        b = to.centres[i]
      const moved = a[3] !== 0 && b[3] !== 0 && a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < Math.cos(0.3 * Math.abs(b[3]))
      // Blend layout x towards y by t, at a share of its size.
      const [x, y, t, size] = moved ? (k < 0.5 ? [old, old, 0, 1 - 2 * k] : [to, to, 0, 2 * k - 1]) : [old, to, k, 1]
      const lerp = (p: number, q: number) => p + (q - p) * t
      // A storm that appears or vanishes grows from, or shrinks to, the centre it has on the other side.
      const centre = y.centres[i][3] === 0 ? x.centres[i] : y.centres[i]
      storm.set(centre[0], centre[1], centre[2], lerp(x.centres[i][3], y.centres[i][3]) * size)
      stormUniforms.uStormLife.value[i].fromArray(x.life[i].map((value, j) => lerp(value, y.life[i][j])))
      const [xa, xb] = x.carry[i],
        [ya, yb] = y.carry[i]
      carry[i].set(lerp(xa[0], ya[0]), lerp(xa[1], ya[1]), lerp(xa[2], ya[2]), lerp(x.dissolve[i], y.dissolve[i]))
      carry[i + STORM_SLOTS].set(lerp(xb[0], yb[0]), lerp(xb[1], yb[1]), lerp(xb[2], yb[2]), 0)
      if (storm.w !== 0 && carry[i].w < 1) dissolving = true
    })
    snapshotUniforms.uDissolving.value = dissolving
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
    // Storms, spells and the storm swing at the snapshot's own time.
    const at = index * SNAPSHOT_SECONDS,
      spell = spellMotion(seed, at)
    placeStorms(at, [cycleA * CYCLE_SECONDS, (cycleB - 0.5) * CYCLE_SECONDS])
    snapshotUniforms.uStormSwing.value = stormSwing(seed, at, change)
    snapshotUniforms.uSpellA.value.fromArray(spell.a)
    snapshotUniforms.uSpellB.value.fromArray(spell.b)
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
      const detail = detailFlow(time)
      uniforms.uDetailA.value.fromArray(detail.a)
      uniforms.uDetailB.value.fromArray(detail.b)
      uniforms.uCloudSwing.value = coverSwing(seed, time, change)
      ease(performance.now())
    },
    /** A live cover, storminess or changing-weather edit: storms ease to the new layout over a moment and the shown snapshots are drawn again. */
    restyle(nextCoverage: number, nextStorminess: number, nextChange: number) {
      if (nextCoverage === coverage && nextStorminess === storminess && nextChange === change) return
      const visible = (c: number) => (c <= 0 ? -1 : Math.min(1, c / 0.25))
      const reshaped = nextStorminess !== storminess || nextChange !== change || nextCoverage <= 0 !== coverage <= 0
      // Spells and storm lives are drawn into the snapshots.
      if (visible(nextCoverage) !== visible(coverage) || nextChange !== change) redraw()
      if (reshaped) easing = { coverage, storminess, change, start: performance.now(), k: 0 }
      coverage = nextCoverage
      storminess = nextStorminess
      change = nextChange
      snapshotUniforms.uClouds.value = coverage
      snapshotUniforms.uChange.value = change
      uniforms.uCloudSwing.value = coverSwing(seed, time, change)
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
      const a = slots[modulo(index, 3)],
        b = slots[modulo(index + 1, 3)]
      uniforms.uWeatherA.value = a.target.texture
      uniforms.uWeatherB.value = b.target.texture
      uniforms.uWeatherVelocity.value = a.wind.texture
      uniforms.uWeatherVelocityB.value = b.wind.texture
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
