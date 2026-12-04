import { PLANET_FAMILIES, PLANET_PALETTES, type BiomePalette, type PlanetFamily } from '../config/planetClimates.js'
import { surfaceSizing } from './sizing.js'
import { TOPOLOGY_VERSION, type GridStyle } from './topology.js'
import { seedFor } from './noise.js'

/** Identifier for the current canonical solid generator. */
export const SURFACE_GENERATOR_VERSION = 'tectonic-v1' as const
/** Identifier for canonical field reconstruction. */
export const SURFACE_SAMPLING_VERSION = 'bspline-u8-v1' as const
/** Fixed for this generator, NOT a graphics-quality choice. Larger budgets need a new version. */
export const CANONICAL_SURFACE_HEIGHT = 512
/** The range of an explicit tectonic plate count. Without one the seed decides (11 to 17, or 18 to 24 on island worlds). */
export const PLATE_COUNT_RANGE = [4, 32] as const
/** A complete versioned solid body, including terrain, climate, clouds, palette and topology. */
export type PlanetDefinition = Readonly<{
  schemaVersion: 1
  generatorVersion: typeof SURFACE_GENERATOR_VERSION
  samplingVersion: typeof SURFACE_SAMPLING_VERSION
  canonicalHeight: typeof CANONICAL_SURFACE_HEIGHT
  id: string
  seed: number
  family: PlanetFamily
  radius: number
  topology: Readonly<{ version: typeof TOPOLOGY_VERSION; frequency: number; style: GridStyle }>
  /** `plates` is an optional explicit plate count; absent, the seed decides it. */
  terrain: Readonly<{ seed: number; scale: number; sea: number; warp: number; contrast: number; plates?: number }>
  climate: Readonly<{ seed: number; warmth: number; wetness: number; latitudeCooling: number; lapse: number }>
  clouds: Readonly<{ seed: number; coverage: number }>
  palette: BiomePalette
}>
const paletteKeys = ['desert', 'grass', 'forest', 'jungle', 'tundra', 'rock', 'snow', 'ocean'] as const
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid planet ${label}`)
  return value as Record<string, unknown>
}
function number(value: unknown, min: number, max: number, label: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
    throw new Error(`Invalid planet ${label}`)
  return value
}
const uint = (value: unknown, label: string) => number(value, 0, 0xffffffff, label, true)
/** Reject unsupported/corrupt worlds rather than quietly rerolling them. Copy and freeze nested records. */
export function parsePlanetDefinition(value: unknown): PlanetDefinition {
  const v = object(value, 'definition')
  if (
    v.schemaVersion !== 1 ||
    v.generatorVersion !== SURFACE_GENERATOR_VERSION ||
    v.samplingVersion !== SURFACE_SAMPLING_VERSION ||
    v.canonicalHeight !== CANONICAL_SURFACE_HEIGHT
  )
    throw new Error('Unsupported planet surface version; this world must not be regenerated with new defaults')
  if (typeof v.id !== 'string' || !v.id.trim() || v.id.length > 160) throw new Error('Invalid planet identity')
  if (typeof v.family !== 'string' || !Object.hasOwn(PLANET_FAMILIES, v.family)) throw new Error('Invalid planet family')
  const radius = number(v.radius, 0.5, 3, 'radius'),
    sizing = surfaceSizing(radius)
  const topology = object(v.topology, 'topology'),
    terrain = object(v.terrain, 'terrain'),
    climate = object(v.climate, 'climate'),
    clouds = object(v.clouds, 'clouds'),
    palette = object(v.palette, 'palette')
  if (
    topology.version !== TOPOLOGY_VERSION ||
    topology.frequency !== sizing.frequency ||
    (topology.style !== 'centroid' && topology.style !== 'voronoi')
  )
    throw new Error('Incompatible planet topology')
  const colours = {} as Record<(typeof paletteKeys)[number], string>
  for (const key of paletteKeys) {
    const colour = palette[key]
    if (typeof colour !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(colour)) throw new Error(`Invalid planet ${key} colour`)
    colours[key] = colour.toLowerCase()
  }
  return Object.freeze({
    schemaVersion: 1,
    generatorVersion: SURFACE_GENERATOR_VERSION,
    samplingVersion: SURFACE_SAMPLING_VERSION,
    canonicalHeight: CANONICAL_SURFACE_HEIGHT,
    id: v.id,
    seed: uint(v.seed, 'seed'),
    family: v.family as PlanetFamily,
    radius,
    topology: Object.freeze({ version: TOPOLOGY_VERSION, frequency: sizing.frequency, style: topology.style }),
    terrain: Object.freeze({
      seed: uint(terrain.seed, 'terrain seed'),
      scale: number(terrain.scale, 1.5, 7, 'terrain scale'),
      sea: number(terrain.sea, 0.05, 0.75, 'sea'),
      warp: number(terrain.warp, 0, 0.7, 'warp'),
      contrast: number(terrain.contrast, 0.7, 2.5, 'contrast'),
      ...(terrain.plates === undefined ? {} : { plates: number(terrain.plates, ...PLATE_COUNT_RANGE, 'plate count', true) }),
    }),
    climate: Object.freeze({
      seed: uint(climate.seed, 'climate seed'),
      warmth: number(climate.warmth, 0.4, 1.3, 'warmth'),
      wetness: number(climate.wetness, 0.1, 0.9, 'wetness'),
      latitudeCooling: number(climate.latitudeCooling, 0.65, 1.4, 'latitude cooling'),
      lapse: number(climate.lapse, 0.3, 1.4, 'lapse'),
    }),
    clouds: Object.freeze({ seed: uint(clouds.seed, 'cloud seed'), coverage: number(clouds.coverage, 0, 1, 'cloud coverage') }),
    palette: Object.freeze(colours),
  })
}
/** Pure, repeatable candidate generation. Supply a server-owned ID/seed; persist the RESULT once. */
export function createPlanetDefinition(options: {
  id: string
  seed: number
  radius?: number
  family?: PlanetFamily
  style?: GridStyle
}): PlanetDefinition {
  const seed = uint(options.seed, 'seed')
  const random = (label: string) => seedFor(seed, `creation-v1:${label}`) / 4294967296
  const families = Object.keys(PLANET_FAMILIES) as PlanetFamily[]
  const family = options.family ?? families[Math.floor(random('family') * families.length)]
  if (!Object.hasOwn(PLANET_FAMILIES, family)) throw new Error('Invalid planet family')
  const tuning = PLANET_FAMILIES[family]
  const range = (label: string, bounds: readonly [number, number]) =>
    Math.round((bounds[0] + (bounds[1] - bounds[0]) * random(label)) * 10000) / 10000
  const radius = options.radius ?? range('radius', [0.75, 1.5])
  const palette = PLANET_PALETTES[family][Math.floor(random('palette') * PLANET_PALETTES[family].length)]
  return parsePlanetDefinition({
    schemaVersion: 1,
    generatorVersion: SURFACE_GENERATOR_VERSION,
    samplingVersion: SURFACE_SAMPLING_VERSION,
    canonicalHeight: CANONICAL_SURFACE_HEIGHT,
    id: options.id,
    seed,
    family,
    radius,
    topology: { version: TOPOLOGY_VERSION, frequency: surfaceSizing(radius).frequency, style: options.style ?? 'centroid' },
    terrain: {
      seed: seedFor(seed, 'terrain-v1'),
      scale: range('scale', tuning.scale),
      sea: range('sea', tuning.sea),
      warp: range('warp', [0.19, 0.39]),
      contrast: range('contrast', [1.45, 1.95]),
    },
    climate: {
      seed: seedFor(seed, 'climate-v1'),
      warmth: range('warmth', tuning.warmth),
      wetness: range('wetness', tuning.wetness),
      latitudeCooling: range('latitudeCooling', [0.95, 1.18]),
      lapse: range('lapse', [0.6, 0.9]),
    },
    clouds: { seed: seedFor(seed, 'clouds-v1'), coverage: range('cloudCoverage', [0.12, 0.36]) },
    palette,
  })
}
/** Validate a solid definition and serialize it in canonical form. */
export function serializePlanetDefinition(definition: PlanetDefinition): string {
  // Stable key order and all resolved values; no quality, camera, display name, or current preset lookup.
  return JSON.stringify(parsePlanetDefinition(definition))
}
/** Parse JSON text and validate a solid definition. */
export function decodePlanetDefinition(text: string): PlanetDefinition {
  if (text.length > 12000) throw new Error('Planet definition exceeds the supported size')
  return parsePlanetDefinition(JSON.parse(text) as unknown)
}
