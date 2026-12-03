import { createPlanetDefinition, parsePlanetDefinition, type PlanetDefinition } from './definition.js'
import { createGasGiant, parseGasGiant, type GasGiantDefinition } from './gasDefinition.js'
import type { PlanetFamily } from '../config/planetClimates.js'
import type { GasPalette } from '../config/gasGiants.js'

export type PlanetBody = PlanetDefinition | GasGiantDefinition
export const isGasBody = (body: PlanetBody): body is GasGiantDefinition => 'kind' in body && body.kind === 'gas-giant'
export function parsePlanetBody(value: unknown): PlanetBody {
  return value && typeof value === 'object' && 'kind' in value ? parseGasGiant(value) : parsePlanetDefinition(value)
}
export const planetBodyKey = (body: PlanetBody) => JSON.stringify(parsePlanetBody(body))

/** Creation resolves every parameter. Persist this result, never a preset name. */
export function createPlanetBody(options: {
  id: string
  seed: number
  radius?: number
  family?: PlanetFamily
  gas?: GasPalette
}): PlanetBody {
  return options.gas ? createGasGiant({ ...options, palette: options.gas }) : createPlanetDefinition(options)
}
