import { TOPOLOGY_VERSION, createSurfaceTopology, type GridStyle } from './topology.js'

/** Region count used as the sizing reference at radius one. */
export const REFERENCE_REGION_COUNT = 642
/** Smallest supported generator radius, in reference-planet units. */
export const MIN_PLANET_RADIUS = 0.5
/** Largest supported generator radius, in reference-planet units. */
export const MAX_PLANET_RADIUS = 3
/** Target mean region area at the reference generator radius. */
export const REFERENCE_REGION_AREA = (4 * Math.PI) / REFERENCE_REGION_COUNT

/** Radius is in reference-planet units, never camera pixels or presentation zoom. */
export function validatePlanetRadius(radius: number): number {
  if (!Number.isFinite(radius) || radius < MIN_PLANET_RADIUS || radius > MAX_PLANET_RADIUS) {
    throw new Error(`Planet radius must be between ${MIN_PLANET_RADIUS} and ${MAX_PLANET_RADIUS} reference radii`)
  }
  return radius
}

/** Select the discrete resolution nearest the requested constant mean region area. */
export function surfaceSizing(radius: number) {
  validatePlanetRadius(radius)
  const targetCount = REFERENCE_REGION_COUNT * radius * radius
  const ideal = Math.sqrt((targetCount - 2) / 10)
  const candidates = [...new Set([Math.floor(ideal), Math.ceil(ideal)])].filter(f => f >= 4 && f <= 24)
  const areaError = (f: number) => Math.abs(Math.log(targetCount / (10 * f * f + 2)))
  const frequency = candidates.sort((a, b) => areaError(a) - areaError(b) || a - b)[0]
  const regionCount = 10 * frequency * frequency + 2
  const regionArea = (4 * Math.PI * radius * radius) / regionCount
  return {
    radius,
    frequency,
    regionCount,
    regionArea,
    meanWidthRatio: Math.sqrt(regionArea / REFERENCE_REGION_AREA),
    topologyVersion: TOPOLOGY_VERSION,
  } as const
}

/** Build a spherical grid at the frequency selected for a generator-space radius. */
export function createPlanetTopology(radius: number, style: GridStyle = 'centroid') {
  return createSurfaceTopology(surfaceSizing(radius).frequency, style)
}

/** A persisted region address keeps this identity, not recalculate it from a quality setting. */
export type SurfaceAddress = Readonly<{
  planetId: string
  topologyVersion: typeof TOPOLOGY_VERSION
  frequency: number
  style: GridStyle
  cellId: number
}>

/** Validate the shape and bounds of a saved region address. */
export function isSurfaceAddress(value: unknown): value is SurfaceAddress {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Partial<SurfaceAddress>
  return (
    v.topologyVersion === TOPOLOGY_VERSION &&
    typeof v.planetId === 'string' &&
    v.planetId.trim().length > 0 &&
    (v.style === 'centroid' || v.style === 'voronoi') &&
    typeof v.frequency === 'number' &&
    Number.isInteger(v.frequency) &&
    v.frequency >= 4 &&
    v.frequency <= 24 &&
    typeof v.cellId === 'number' &&
    Number.isInteger(v.cellId) &&
    v.cellId >= 0 &&
    v.cellId < 10 * v.frequency ** 2 + 2
  )
}
