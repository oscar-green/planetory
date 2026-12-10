import { createPlanetDefinition, parsePlanetDefinition, type PlanetDefinition } from './definition.js'
import { createGasGiant, parseGasGiant, type GasGiantDefinition } from './gasDefinition.js'
import type { PlanetFamily } from '../config/planetClimates.js'
import type { GasPalette } from '../config/gasGiants.js'

/** A resolved solid or gas definition; narrow with `isGasBody`. */
export type PlanetBody = PlanetDefinition | GasGiantDefinition
/** Narrow a resolved body to a gas definition. */
export const isGasBody = (body: PlanetBody): body is GasGiantDefinition => 'kind' in body && body.kind === 'gas-giant'
/** Validate either a solid or a gas definition according to its kind discriminator. */
export function parsePlanetBody(value: unknown): PlanetBody {
  return value && typeof value === 'object' && 'kind' in value ? parseGasGiant(value) : parsePlanetDefinition(value)
}
/** Canonical serialized identity of a validated resolved body. */
export const planetBodyKey = (body: PlanetBody) => JSON.stringify(parsePlanetBody(body))

/** Create a body with every parameter resolved. Save the result, not the preset name. */
export function createPlanetBody(options: {
  id: string
  seed: number
  radius?: number
  family?: PlanetFamily
  gas?: GasPalette
}): PlanetBody {
  return options.gas ? createGasGiant({ ...options, palette: options.gas }) : createPlanetDefinition(options)
}
