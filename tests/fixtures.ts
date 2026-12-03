import { newWorld, resolveWorld } from '../src/index.js'
import { defaultPlanetStyle } from '../src/kinds.js'
import type { PlanetBody } from '../src/generator/body.js'
import type { SurfaceQuality } from '../src/surface/view.js'
const kinds = {
  temperate: 'continents',
  violet: 'alien',
  arid: 'desert',
  wet: 'islands',
  dark: 'dark',
  frozen: 'ice',
  banded: 'giant',
} as const
let quality: SurfaceQuality = 'high'
export function getPlanetBody(id: string) {
  return resolveWorld(newWorld(kinds[id as keyof typeof kinds], 42)).body
}
export function getPlanetDefinition(id: string) {
  return { body: getPlanetBody(id) }
}
export function planetStyle(body: PlanetBody) {
  return defaultPlanetStyle(body)
}
export function surfaceOptions(body: PlanetBody) {
  return { quality, style: defaultPlanetStyle(body) }
}
export function setVisualQualityTier(value: SurfaceQuality) {
  quality = value
}
