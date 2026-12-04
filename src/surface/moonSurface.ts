import * as THREE from 'three'
import { forgeNoise } from './procedural/noise.js'
import { forgeCraters } from './procedural/craters.js'

/** Presentation-only moon character; geometry, orbit and seeded draws are unchanged. */
export const MOON_KINDS = ['grey', 'rust', 'icy', 'volcanic', 'dark'] as const
export type MoonKind = (typeof MOON_KINDS)[number]
const KIND_WEIGHTS: Readonly<Record<MoonKind, number>> = { grey: 0.35, rust: 0.2, icy: 0.2, volcanic: 0.1, dark: 0.15 }

/** Derives a kind from the planet seed and moon index without consuming seeded draws. */
export function moonKind(planetSeed: number, index: number): MoonKind {
  let hash = Math.imul((planetSeed >>> 0) ^ Math.imul(index + 1, 0x9e3779b1), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  let roll = ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000
  for (const kind of MOON_KINDS) {
    roll -= KIND_WEIGHTS[kind]
    if (roll <= 0) return kind
  }
  return 'grey'
}

type Rgb = readonly [number, number, number]
/**
 * A kind is a palette and a few numbers over one shared geology, the way a
 * planet's climate dresses one shared terrain. Colours multiply the moon's tint.
 */
type MoonLook = Readonly<{
  /** Old cratered highlands, and the shade their provinces drift toward. */
  high: Rgb
  highAlt: Rgb
  /** The plains that flood the lowlands, and a second unit of them. */
  low: Rgb
  lowAlt: Rgb
  /** Fresh ejecta and rays. */
  fresh: Rgb
  /** Stain on ground just above the plains, and its strength. */
  halo: readonly [number, number, number, number]
  /** Height the plains rise to, in the broad terrain's units: higher floods more. */
  flood: number
  /** Light the plains give off themselves: molten rock. */
  glow?: Rgb
  /** How bright rays and fresh ejecta are, 0..1. */
  rays: number
  /** Crater density, 0..1. */
  craters: number
  /** Highland ruggedness. */
  rugged: number
}>
const LOOKS: Readonly<Record<MoonKind, MoonLook>> = {
  // Bright anorthosite highlands, dark basalt seas.
  grey: {
    high: [1.02, 1.01, 1],
    highAlt: [0.86, 0.86, 0.87],
    low: [0.4, 0.41, 0.45],
    lowAlt: [0.5, 0.48, 0.46],
    fresh: [1.45, 1.45, 1.45],
    halo: [0.6, 0.6, 0.62, 0.25],
    flood: -0.06,
    rays: 0.35,
    craters: 1,
    rugged: 1,
  },
  // Dusty ochre uplands over dark, wind-swept basalt plains.
  rust: {
    high: [1.08, 0.76, 0.55],
    highAlt: [0.84, 0.56, 0.4],
    low: [0.52, 0.36, 0.29],
    lowAlt: [0.66, 0.44, 0.32],
    fresh: [1.35, 1.05, 0.82],
    halo: [0.9, 0.6, 0.42, 0.3],
    flood: -0.12,
    rays: 0.3,
    craters: 0.9,
    rugged: 1.2,
  },
  // Old, dirty ice highlands and young, clean ice plains.
  icy: {
    high: [1.02, 0.97, 0.9],
    highAlt: [0.8, 0.72, 0.63],
    low: [1.3, 1.34, 1.4],
    lowAlt: [1.16, 1.24, 1.34],
    fresh: [1.5, 1.52, 1.55],
    halo: [1.2, 1.2, 1.2, 0.25],
    flood: 0.03,
    rays: 0.4,
    craters: 0.5,
    rugged: 0.7,
  },
  // Dark basalt crust stained with sulphur, around seas of molten rock.
  volcanic: {
    high: [0.4, 0.35, 0.31],
    highAlt: [0.95, 0.7, 0.34],
    low: [0.07, 0.06, 0.06],
    lowAlt: [0.12, 0.075, 0.06],
    fresh: [1.2, 1.1, 0.9],
    halo: [1.0, 0.5, 0.2, 0.7],
    glow: [1.0, 0.26, 0.03],
    flood: -0.14,
    rays: 0.2,
    craters: 0.3,
    rugged: 1.2,
  },
  // Carbon-dark regolith; impacts dig up bright ice.
  dark: {
    high: [0.3, 0.285, 0.27],
    highAlt: [0.38, 0.33, 0.29],
    low: [0.22, 0.22, 0.23],
    lowAlt: [0.27, 0.255, 0.25],
    fresh: [1.5, 1.5, 1.55],
    halo: [0.4, 0.4, 0.4, 0],
    flood: -0.2,
    rays: 0.35,
    craters: 1,
    rugged: 1,
  },
}

/*
 * Procedural albedo and exactly-lit relief for a moon, evaluated per fragment
 * in the moon's own frame, built the way the planets are: one terrain, a level
 * that floods it, and colour that follows the result. Broad highlands and
 * basins plus the largest impacts make the terrain; plains (lava seas, or
 * clean ice) fill everything below the flood level, so they have real shores,
 * fill old craters and leave islands. Later, smaller impacts land on both.
 * Detail fades before it would be smaller than a pixel.
 */
const moonSampling = /* glsl */ `
uniform float uMoonSeed;
uniform vec3 uMoonTint, uMoonHigh, uMoonHighAlt, uMoonLow, uMoonLowAlt, uMoonFresh, uMoonGlow;
uniform vec4 uMoonHalo, uMoonShape;
${forgeNoise}
${forgeCraters}
const float MOON_RELIEF = 0.02;
vec3 moonSurface(vec3 b, float fp, out vec3 grad, out float glow) {
  vec3 o = forgeHash3(vec3(uMoonSeed, 7.0, 1.0)) * 64.0;
  float fresh = 0.0, floorMask = 0.0, density = uMoonShape.y;
  vec4 h = fbmd(b + o, 1.15, 6, 0.52, fp) * MOON_RELIEF;
  vec4 basins = craterOctave(b, 2.6, 0.5 * density, uMoonSeed + 1.0, fp, 0.0, fresh, floorMask);
  // The shore is where the terrain crosses the flood level; dividing by the
  // slope turns height into distance, so it is one soft pixel wide at any zoom.
  // Basins count for less than their depth: one alone in the highlands stays dry.
  vec4 sill = h + basins * 0.4;
  float level = uMoonShape.x * MOON_RELIEF, above = sill.x - level;
  float slope = max(length(sill.yzw - b * dot(sill.yzw, b)), 0.02);
  float plain = 1.0 - smoothstep(-1.0, 1.0, above / (slope * max(fp * 0.8, 0.0012)));
  fresh *= 1.0 - plain; floorMask *= 1.0 - plain;
  h += basins + erodedd(b + o + 30.0, 6.0, 7, fp) * 0.006 * uMoonShape.z;
  h = mix(h, vec4(level, vec3(0.0)), plain);
  h += craterOctave(b, 5.5, 0.7 * density, uMoonSeed + 2.0, fp, plain, fresh, floorMask);
  h += craterOctave(b, 11.0, 0.85 * density, uMoonSeed + 3.0, fp, plain, fresh, floorMask);
  h += craterOctave(b, 20.0, density, uMoonSeed + 4.0, fp, plain, fresh, floorMask);
  h += craterOctave(b, 36.0, density, uMoonSeed + 5.0, fp, plain, fresh, floorMask);
  h += craterOctave(b, 64.0, density, uMoonSeed + 6.0, fp, plain, fresh, floorMask);
  h += craterOctave(b, 115.0, density, uMoonSeed + 7.0, fp, plain, fresh, floorMask);

  float province = fbmd(b + o + 90.0, 2.4, 5, 0.55, fp).x;
  float grain = fbmd(b + o + 140.0, 26.0, 4, 0.6, fp).x;
  vec3 high = mix(uMoonHigh, uMoonHighAlt, smoothstep(-0.2, 0.3, province));
  // Ground just above the plains is stained by them.
  high = mix(high, uMoonHalo.rgb, uMoonHalo.a * exp(-max(above, 0.0) / (0.12 * MOON_RELIEF)));
  vec3 low = mix(uMoonLow, uMoonLowAlt, smoothstep(-0.06, 0.06, fbmd(b + o + 200.0, 3.2, 4, 0.5, fp).x));
  vec3 albedo = mix(high * (1.0 + 0.1 * grain), low * (1.0 + 0.05 * grain), plain);
  // Steep walls shed their dust and show brighter rock.
  albedo *= 1.0 + 0.12 * min(length(h.yzw - b * dot(h.yzw, b)), 0.6) - floorMask * 0.06;
  // Molten plains glow along their shores and where the crust is thin.
  float hot = smoothstep(0.28, 0.62, fbmd(b + o + 260.0, 9.0, 5, 0.55, fp).x);
  glow = plain * (0.015 + 0.985 * max(hot * hot, exp(min(above, 0.0) / (slope * 0.006))));
  albedo = mix(albedo, uMoonFresh, clamp(fresh, 0.0, 1.0) * uMoonShape.w);
  grad = h.yzw;
  return min(albedo * uMoonTint, vec3(0.96));
}
`

/*
 * Dusty airless ground is not a matte ball: it throws light back toward the
 * sun, so a full moon is nearly as bright at its edge as at its centre
 * (lunar-Lambert, McEwen 1991). Applied to the system's own sunlight; the fill
 * light is cut so the night side is as dark as a planet's.
 */
const MOON_PHOTOMETRY = /* glsl */ `
  vec3 moonSmooth = normalize(vNormal), moonView = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
  float moonSunward = max(dot(moonSmooth, normalize((viewMatrix * vec4(uSunWorld, 0.0)).xyz)), 0.0);
  reflectedLight.directDiffuse *= min(0.35 + 1.3 / (moonSunward + max(dot(moonSmooth, moonView), 0.0) + 0.12), 2.0);
  reflectedLight.indirectDiffuse *= 0.4;`

export function applyMoonSurface(material: THREE.MeshStandardMaterial, kind: MoonKind, seed: number, tint: THREE.Color) {
  const look = LOOKS[kind]
  const uniforms = {
    uMoonSeed: { value: (seed % 997) + 1 },
    uMoonTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
    uMoonHigh: { value: new THREE.Vector3(...look.high) },
    uMoonHighAlt: { value: new THREE.Vector3(...look.highAlt) },
    uMoonLow: { value: new THREE.Vector3(...look.low) },
    uMoonLowAlt: { value: new THREE.Vector3(...look.lowAlt) },
    uMoonFresh: { value: new THREE.Vector3(...look.fresh) },
    uMoonHalo: { value: new THREE.Vector4(...look.halo) },
    // The flood level wanders with the seed, so moons of one kind differ in how much is sea.
    uMoonShape: { value: new THREE.Vector4(look.flood + (((seed * 37) % 101) / 100 - 0.5) * 0.12, look.craters, look.rugged, look.rays) },
    uMoonGlow: { value: new THREE.Vector3(...(look.glow ?? [0, 0, 0])) },
  }
  const previous = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    const sunLit = shader.fragmentShader.includes('uSunWorld')
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMoonDir, vMoonX, vMoonY, vMoonZ;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vMoonDir = normalize(position);
  vMoonX = normalMatrix * vec3(1.0, 0.0, 0.0); vMoonY = normalMatrix * vec3(0.0, 1.0, 0.0); vMoonZ = normalMatrix * vec3(0.0, 0.0, 1.0);`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMoonDir, vMoonX, vMoonY, vMoonZ;\n${moonSampling}`)
      .replace(
        '#include <map_fragment>',
        `
  vec3 moonDir = normalize(vMoonDir), moonGrad;
  float moonFootprint = max(length(dFdx(moonDir)), length(dFdy(moonDir))), moonGlow;
  diffuseColor.rgb *= moonSurface(moonDir, moonFootprint, moonGrad, moonGlow);`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
  totalEmissiveRadiance += uMoonGlow * moonGlow;${sunLit ? MOON_PHOTOMETRY : ''}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
  // Exact relief: tilt the view-space normal by the surface gradient. Crater
  // slopes are steep, so a small tilt keeps the barren, very low relief look
  // instead of saturating into a golf ball near the terminator.
  vec3 moonGradView = moonGrad.x * vMoonX + moonGrad.y * vMoonY + moonGrad.z * vMoonZ;
  normal = normalize(normal - (moonGradView - normal * dot(moonGradView, normal)) * 0.12);`,
      )
  }
  const previousKey = material.customProgramCacheKey.bind(material)
  // One program for every moon: kind and seed are uniforms.
  material.customProgramCacheKey = () => `${previousKey()}|procedural-moon`
  return material
}
