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
  /** Lava: tints its temperature ramp from deep red to near white. */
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

/*
 * The surface's fixed colours are uniforms, so every colour edit applies to a
 * running planet. Where a style replaces none, each uniform holds exactly the
 * colour the shader always used, so an untouched world looks as it always did.
 */
const scaled = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k]
const whitened = (c: Rgb, k: number): Rgb => [c[0] + (1 - c[0]) * k, c[1] + (1 - c[1]) * k, c[2] + (1 - c[2]) * k]
function shaderColours(style: PlanetStyle): Record<string, Rgb> {
  const c = style.colours ?? {}
  return {
    uLavaColour: c.lava ?? [1, 0.32, 0.06],
    uTarDeep: c.tar ? scaled(c.tar, 0.18) : [0.01, 0.009, 0.008],
    uTarShore: c.tar ?? [0.055, 0.036, 0.02],
    uShelfColour: c.shallows ?? [0.16, 0.62, 0.6],
    uShallowColour: c.shallows ?? [0.1, 0.62, 0.6],
    uCityDim: c.cities ?? [1, 0.55, 0.2],
    uCityBright: c.cities ? whitened(c.cities, 0.6) : [1, 0.86, 0.62],
    uSunTint: c.sun ?? [1, 1, 1],
  }
}

/** Uniforms for the surface's fixed colours, a style's replacements over the shader's own. */
export function colourUniforms(style: PlanetStyle): Record<string, THREE.IUniform<THREE.Vector3>> {
  return Object.fromEntries(Object.entries(shaderColours(style)).map(([name, value]) => [name, { value: new THREE.Vector3(...value) }]))
}

/** Writes a style's colours into uniforms made by `colourUniforms`. */
export function updateColours(uniforms: Record<string, THREE.IUniform>, style: PlanetStyle) {
  for (const [name, value] of Object.entries(shaderColours(style)))
    if (uniforms[name]?.value instanceof THREE.Vector3) uniforms[name].value.set(...value)
}

export const colourSampling = /* glsl */ `
uniform vec3 uLavaColour, uTarDeep, uTarShore, uShelfColour, uShallowColour, uCityDim, uCityBright, uSunTint;
#define PLANET_LAVA uLavaColour
#define PLANET_TAR_DEEP uTarDeep
#define PLANET_TAR_SHORE uTarShore
#define PLANET_SHELF uShelfColour
#define PLANET_SHALLOWS uShallowColour
#define PLANET_CITY_DIM uCityDim
#define PLANET_CITY_BRIGHT uCityBright
`
