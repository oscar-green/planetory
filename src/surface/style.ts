import * as THREE from 'three'
import type { PlanetAir } from './airTables.js'
import type { PlanetGrade } from './planetGrade.js'
import type { PlanetNight } from './nightSide.js'
import type { GasLook, PlanetLook } from './worldLooks.js'

type Rgb = readonly [number, number, number]

/**
 * How a world is dressed, apart from its geography: surface character, night
 * side, colour grade and air. Presentation only. The renderer never chooses a
 * style from a world's identity; its caller resolves one and passes it in.
 */
export type PlanetStyle = Readonly<{
  look: PlanetLook
  night: PlanetNight
  grade: PlanetGrade
  /** Solid worlds' air. Gas giants wear a haze in their own band colour. */
  air: PlanetAir
  gas: GasLook
  /** Optional replacements for colours the shader otherwise fixes, in linear light. */
  colours?: StyleColours
}>

export type StyleColours = Readonly<{
  /** Glowing fissures. */
  lava?: Rgb
  /** Tar at the shore; the deep tar is a darker shade of it. */
  tar?: Rgb
  /** Turquoise of shallow shelves. */
  shallows?: Rgb
  /** Sodium colour of city lights. */
  cities?: Rgb
  /** Sunlight colour on the surface and clouds. */
  sun?: Rgb
}>

/** True when a style replaces any fixed shader colour. One program then serves every choice. */
export const customColours = (style: PlanetStyle) => Boolean(style.colours && Object.values(style.colours).some(Boolean))

const DEFAULT_COLOURS = {
  lava: [1, 0.32, 0.06],
  tar: [0.055, 0.036, 0.02],
  shallows: [0.1, 0.62, 0.6],
  cities: [1, 0.55, 0.2],
  sun: [1, 1, 1],
} as const satisfies Record<keyof StyleColours, Rgb>

/** The colours a style shows, its replacements over the shader's own. */
export function styleColours(style: PlanetStyle): Required<StyleColours> {
  return { ...DEFAULT_COLOURS, ...Object.fromEntries(Object.entries(style.colours ?? {}).filter(([, value]) => value)) }
}

/** Uniforms for replaced colours; none when the style keeps the shader's own. */
export function customColourUniforms(style: PlanetStyle): Record<string, THREE.IUniform> {
  if (!customColours(style)) return {}
  const c = styleColours(style)
  return {
    uLavaColour: { value: new THREE.Vector3(...c.lava) },
    uTarColour: { value: new THREE.Vector3(...c.tar) },
    uShallowColour: { value: new THREE.Vector3(...c.shallows) },
    uCityColour: { value: new THREE.Vector3(...c.cities) },
    uSunTint: { value: new THREE.Vector3(...c.sun) },
  }
}

/** Writes a style's colours into uniforms made by `customColourUniforms`. */
export function updateCustomColours(uniforms: Record<string, THREE.IUniform>, style: PlanetStyle) {
  const c = styleColours(style)
  for (const [name, value] of [
    ['uLavaColour', c.lava],
    ['uTarColour', c.tar],
    ['uShallowColour', c.shallows],
    ['uCityColour', c.cities],
    ['uSunTint', c.sun],
  ] as const)
    if (uniforms[name]?.value instanceof THREE.Vector3) uniforms[name].value.set(...value)
}

/*
 * Without PLANET_CUSTOM_COLOURS every name expands to the literal the shader
 * always used, so the default program is the original one.
 */
export const customColourSampling = /* glsl */ `
#ifdef PLANET_CUSTOM_COLOURS
uniform vec3 uLavaColour, uTarColour, uShallowColour, uCityColour, uSunTint;
#define PLANET_LAVA uLavaColour
#define PLANET_TAR_DEEP (uTarColour*0.18)
#define PLANET_TAR_SHORE uTarColour
#define PLANET_SHELF uShallowColour
#define PLANET_SHALLOWS uShallowColour
#define PLANET_CITY_DIM uCityColour
#define PLANET_CITY_BRIGHT mix(uCityColour,vec3(1.0),0.6)
#define PLANET_SUN_TINT uSunTint
#else
#define PLANET_LAVA vec3(1.0,0.32,0.06)
#define PLANET_TAR_DEEP vec3(0.010,0.009,0.008)
#define PLANET_TAR_SHORE vec3(0.055,0.036,0.020)
#define PLANET_SHELF vec3(0.16,0.62,0.6)
#define PLANET_SHALLOWS vec3(0.1,0.62,0.6)
#define PLANET_CITY_DIM vec3(1.0,0.55,0.2)
#define PLANET_CITY_BRIGHT vec3(1.0,0.86,0.62)
#endif
`
