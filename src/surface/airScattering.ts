import { lookMultiplier } from './lookTuning.js'
import * as THREE from 'three'
import { isGasBody, type PlanetBody } from '../generator/body.js'
import { AIR_LUT, AIR_TOP_HEIGHTS, airOptics, airOpticsKey, solidAirTables, type PlanetAir } from './airTables.js'
import { limbAurora, limbAuroraComposite } from './aurora.js'
import { limbRay, planetAirOutput, surfaceAirComposite } from './atmosphere.js'
import type { PlanetPixels } from './data.js'
import { planetFeature } from './features.js'
import { requestAirTables } from './loader.js'

/*
 * Solid worlds' air from precomputed scattering tables (airTables.ts). The
 * surface worker builds the tables with the field; install uploads them as two
 * half-float textures shared by every world with the same air. Gas giants keep
 * the analytic air in atmosphere.ts.
 */

function halfTexture<T extends THREE.Texture>(texture: T) {
  texture.type = THREE.HalfFloatType
  texture.format = THREE.RGBAFormat
  texture.colorSpace = THREE.NoColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
  texture.generateMipmaps = false
  texture.needsUpdate = true
  return texture
}

type SharedTables = { lut: THREE.Data3DTexture; ground: THREE.DataTexture; owners: number }
const shared = new Map<string, SharedTables>()

/** Leases the textures for one kind of air; equal optics share one upload. */
function acquireAirTextures(key: string, tables: () => Uint16Array<ArrayBuffer>) {
  let entry = shared.get(key)
  if (!entry) {
    const { disk, ring, phi, theta, ground } = AIR_LUT,
      split = (disk + ring) * phi * theta * 4,
      packed = tables()
    const lut = halfTexture(new THREE.Data3DTexture(packed.subarray(0, split), disk + ring, phi, theta))
    lut.wrapR = THREE.ClampToEdgeWrapping
    lut.name = 'Planet air scattering'
    entry = { lut, ground: halfTexture(new THREE.DataTexture(packed.subarray(split), ground, 2)), owners: 0 }
    entry.ground.name = 'Planet air ground light'
    shared.set(key, entry)
  }
  entry.owners++
  const held = entry
  let released = false
  return {
    textures: [held.lut, held.ground],
    release() {
      if (released) return
      released = true
      if (--held.owners > 0) return
      held.lut.dispose()
      held.ground.dispose()
      shared.delete(key)
    },
  }
}

type Lease = ReturnType<typeof acquireAirTextures>

/** Optics key of the tables in use, for leak tests: one entry per kind of air on screen. */
export const airTextureKeys = () => [...shared.keys()]

/**
 * The scattering air of one solid surface view, or undefined for gas giants
 * and when `?planetOff=air`. Its uniforms join the surface and limb shell
 * materials; install adopts the worker's tables and returns them for upload.
 * `show` writes the analytic air uniforms that must change with the tables.
 */
export function createSurfaceAirTables(body: PlanetBody, air: PlanetAir, show: (air: PlanetAir) => void) {
  if (isGasBody(body) || !planetFeature('air')) return undefined
  const kind = (value: PlanetAir) => ({ air: value, key: airOpticsKey(airOptics(value)) })
  // `shown` is the air on screen (or installed next); `wanted` the newest asked for.
  let shown = kind(air),
    wanted = shown,
    pending: ReturnType<typeof requestAirTables> | undefined,
    disposed = false
  const uniforms = {
    uAirLut: { value: null as THREE.Data3DTexture | null },
    uAirGround: { value: null as THREE.DataTexture | null },
    uAirTop: { value: AIR_TOP_HEIGHTS * air.height },
  }
  let lease: Lease | undefined
  const adopt = (next: Lease) => {
    const previous = lease
    lease = next
    ;[uniforms.uAirLut.value, uniforms.uAirGround.value] = lease.textures as [THREE.Data3DTexture, THREE.DataTexture]
    previous?.release()
  }
  /** New tables, their uniforms and the analytic air change together, so no frame mixes two kinds of air. */
  function swap(target: typeof shown, tables?: Uint16Array<ArrayBuffer>) {
    // Called without tables only when they are shown or shared already. Before
    // install this lease stands in for the worker's tables of the built air.
    if (target.key !== shown.key) adopt(acquireAirTextures(target.key, () => tables!))
    shown = target
    uniforms.uAirTop.value = AIR_TOP_HEIGHTS * target.air.height
    show(target.air)
  }
  /** One table request at a time, always for the newest air; equal or shared optics swap at once. */
  function settle() {
    if (disposed || pending) return
    if (wanted.key === shown.key || shared.has(wanted.key)) return swap(wanted)
    const target = wanted,
      request = (pending = requestAirTables(target.air))
    request.data.then(
      reply => {
        pending = undefined
        if (disposed) return
        // Superseded air is dropped; the newest is asked for next.
        if (target.key === wanted.key) swap(wanted, reply.tables)
        settle()
      },
      () => {
        // No worker or a timeout: keep the air on screen; the next edit tries again.
        pending = undefined
        if (target.key !== wanted.key) settle()
      },
    )
  }
  const cancel = () => {
    disposed = true
    pending?.cancel()
  }
  return {
    uniforms,
    install(data: PlanetPixels) {
      // Callers that bypass the worker (tests, labs) build the tables here.
      // The worker's tables are for the air it was asked for; anything else is built here.
      adopt(acquireAirTextures(shown.key, () => (data.air && data.airKey === shown.key ? data.air : solidAirTables(shown.air))))
      return lease!.textures
    },
    /** Shows `next` once its tables arrive from a worker; until then the previous air stays whole. */
    restyle(next: PlanetAir) {
      wanted = kind(next)
      settle()
    },
    cancel,
    release() {
      cancel()
      lease?.release()
      lease = undefined
    },
  }
}

/*
 * Display mapping. In-scattered light is in units of the sun's irradiance;
 * surfaces are lit at about 1.65/pi of it, so one exposure keeps air and ground
 * in proportion. Sky targets hold display-encoded colour, so the light is
 * compressed and added in display space, as the analytic air is.
 */
const lutSampling = /* glsl */ `
uniform highp sampler3D uAirLut;
uniform sampler2D uAirGround;
uniform float uAirTop;
const float AIR_EXPOSURE=12.0;
/** x: table position within the disc or ring half; cosSunView selects the slice. */
vec4 airLutAt(float x, float half_, float cosPhi, float cosSunView) {
  float u=(half_*${AIR_LUT.disk.toFixed(1)}+0.5+clamp(x,0.0,1.0)*${(AIR_LUT.disk - 1).toFixed(1)})/${(AIR_LUT.disk + AIR_LUT.ring).toFixed(1)};
  float v=(0.5+clamp(0.5-0.5*cosPhi,0.0,1.0)*${(AIR_LUT.phi - 1).toFixed(1)})/${AIR_LUT.phi.toFixed(1)};
  float w=(0.5+acos(clamp(cosSunView,-1.0,1.0))*${((AIR_LUT.theta - 1) / Math.PI).toFixed(6)})/${AIR_LUT.theta.toFixed(1)};
  return texture(uAirLut,vec3(u,v,w));
}
/** Closest approach on the view plane and its cosine from the sun's side. */
float airCosPhi(vec3 plane, vec3 sunPlane) {
  float a=length(plane),b=length(sunPlane);
  return a*b>1e-7?dot(plane,sunPlane)/(a*b):1.0;
}
vec4 airRing(float rc, float cosPhi, float cosSunView) { return airLutAt(sqrt(max(rc-1.0,0.0)/uAirTop),1.0,cosPhi,cosSunView); }
vec4 airDisk(float mu, float cosPhi, float cosSunView) { return airLutAt(1.0-sqrt(max(mu,0.0)),0.0,cosPhi,cosSunView); }
vec3 airDisplay(vec3 light) {
  vec3 x=light*AIR_EXPOSURE;
  // Soft shoulder: thin air adds linearly, a bright limb saturates but can
  // still pass 1 slightly to reach the celestial glow.
  return x/(1.0+x*0.8);
}
`

const groundRow = (row: number) =>
  `texture(uAirGround,vec2((0.5+(sunDot*0.5+0.5)*${(AIR_LUT.ground - 1).toFixed(1)})/${AIR_LUT.ground.toFixed(1)},${row.toFixed(2)})).rgb`

/**
 * Ground light for the solid surface, with or without the tables:
 * groundSunlight reddens the sun by its path through the air, groundSkylight
 * is the hemisphere of lit sky (zero for the analytic air), groundWrap lets
 * light wrap a little past the terminator.
 */
export const solidAirLight = /* glsl */ `
#ifdef PLANET_AIR_TABLES
${lutSampling}
// Colour only: the diffuse term shapes the terminator, so relief that catches
// the sun just past it keeps the grazing (reddest) light instead of none.
vec3 groundSunlight(float sunDot) { sunDot=max(sunDot,0.03); return ${groundRow(0.25)}; }
// Skylight carries light past the terminator, so less wrap is needed.
vec3 groundSkylight(float sunDot) { return ${groundRow(0.75)}*0.35; }
float groundWrap() { return 0.035; }
#else
vec3 groundSunlight(float sunDot) { return airTint(sunDot,0.35*min(uAirDensity,1.0)); }
vec3 groundSkylight(float sunDot) { return vec3(0.0); }
float groundWrap() { return 0.05*min(uAirDensity,1.5); }
#endif
`

/** Appended after the solid surface's display-space output: air in front of the ground. */
export const solidAirComposite = /* glsl */ `
#ifdef PLANET_AIR_TABLES
  {
    float mu=max(dot(n,toViewer),0.0),cosSunView=dot(uSun,toViewer);
    vec3 plane=n-toViewer*dot(n,toViewer),sunPlane=uSun-toViewer*cosSunView;
    float cosPhi=airCosPhi(plane,sunPlane);
    float rc=length(plane);
    vec4 air=airDisk(mu,cosPhi,cosSunView);
    // Meet the limb shell's innermost value at the disc edge, over a pixel.
    air=mix(airRing(1.0,cosPhi,cosSunView),air,smoothstep(0.0,max(fwidth(rc)*1.5,1e-4),1.0-rc));
    // Authored ground colours assume clear air: haze over the disc is held
    // back toward the centre and reaches full strength at the limb.
    float rim=(1.0-mu)*(1.0-mu);
    float haze=${lookMultiplier('haze') === 1 ? '0.04+0.96*rim*rim' : `clamp((0.04+0.96*rim*rim)*${lookMultiplier('haze').toFixed(6)},0.0,1.0)`};
    gl_FragColor.rgb=gl_FragColor.rgb*mix(1.0,air.a,haze)+airDisplay(air.rgb)*haze;
  }
#else
${surfaceAirComposite}
#endif
`

/** The limb of a world with scattering tables. */
export const atmosphereTableFragment = /* glsl */ `
${limbRay}
uniform float uShellScale, uAirHeight, uAirDensity;
${limbAurora}
${lutSampling}
void main() {
  #include <logdepthbuf_fragment>
  vec3 plane=limbPoint();
  float rc=length(plane),cosSunView=dot(uSun,toViewer);
  vec4 air=airRing(rc,airCosPhi(plane,uSun-toViewer*cosSunView),cosSunView);
  float fade=1.0-smoothstep(uShellScale-uAirTop*0.3,uShellScale,rc);
  gl_FragColor=vec4(airDisplay(air.rgb)*fade,(1.0-air.a)*fade);
  ${limbAuroraComposite}
  ${planetAirOutput}
}`
