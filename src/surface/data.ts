import { isGasBody, planetBodyKey, type PlanetBody } from '../generator/body.js'
import type { PlanetPixels as CanonicalPixels } from '../generator/surfaceField.js'
import { validAirTables } from './airTables.js'
import { validLandMaps, type LandMaps } from './landMaps.js'

export { generatePlanetPixels } from '../generator/surfaceField.js'
/** Canonical geography plus worker-prepared cosmetic air (never cached) and land maps (cached beside it). */
export type PlanetPixels = CanonicalPixels & { air?: Uint16Array<ArrayBuffer>; airKey?: string; land?: LandMaps }

export function validPlanetPixels(value: unknown, body: PlanetBody): value is PlanetPixels {
  if (!value || typeof value !== 'object') return false
  const v = value as PlanetPixels
  if (v.key !== planetBodyKey(body) || v.width !== 1024 || v.height !== 512 || v.field?.length !== 1024 * 512 * 4) return false
  if (isGasBody(body)) {
    if (!(v.field instanceof Uint16Array) || v.biomes !== undefined || v.biomeWeights !== undefined) return false
    // The reply is validated on the main thread too. Avoid two million callback
    // invocations while still checking every half float for finite [0,1] weather.
    for (let i = 0; i < v.field.length; i++) if (v.field[i] > 0x3c00) return false
    return true
  }
  return (
    v.field instanceof Uint8Array &&
    v.biomes instanceof Uint8Array &&
    v.biomes.length === v.field.length &&
    // Entries cached before the weights existed are misses.
    v.biomeWeights instanceof Uint8Array &&
    v.biomeWeights.length === v.field.length * 2
  )
}

/** A worker reply; solid air is optional (install builds it if missing) but must be sound when present. */
export function validPlanetReply(value: unknown, body: PlanetBody): value is PlanetPixels {
  return (
    validPlanetPixels(value, body) &&
    (isGasBody(body) ||
      ((value.air === undefined || validAirTables(value.air)) &&
        (value.land === undefined || validLandMaps(value.land, value.width, value.height))))
  )
}
