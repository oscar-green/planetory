import { GAS_PALETTES, type GasPalette } from '../config/gasGiants.js'
import { seedFor } from './noise.js'

/** The saved gas generator identifier. */
export const GAS_GENERATOR = 'gas-bands-v1' as const
/** Canonical gas map column count. */
export const GAS_MAP_WIDTH = 1024
/** Canonical gas map row count. */
export const GAS_MAP_HEIGHT = 512
/** A saved gas storm's location, angular dimensions and twist. */
export type GasStorm = Readonly<{ longitude: number; latitude: number; width: number; height: number; twist: number }>
/** A complete versioned gas body: palette, bands, storms and seeds. It has no terrain or sea fields. */
export type GasGiantDefinition = Readonly<{
  schema: 1
  kind: 'gas-giant'
  generator: typeof GAS_GENERATOR
  id: string
  seed: number
  radius: number
  flowSeed: number
  detailSeed: number
  bands: number
  turbulence: number
  contrast: number
  palette: readonly [string, string, string, string, string]
  storms: readonly GasStorm[]
}>
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid gas giant definition')
  return value as Record<string, unknown>
}
function number(value: unknown, min: number, max: number, name: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Invalid gas giant ${name}`)
  }
  return value
}
/** Strict version dispatch; an unknown generator is never silently replaced with current defaults. */
/** The most storms a gas giant holds. */
export const MAX_GAS_STORMS = 10

/** Validate and normalize an unknown object as a resolved gas definition. */
export function parseGasGiant(value: unknown): GasGiantDefinition {
  const v = record(value)
  if (v.schema !== 1 || v.kind !== 'gas-giant' || v.generator !== GAS_GENERATOR)
    throw new Error('Unsupported gas giant version or body type')
  if (typeof v.id !== 'string' || !v.id.trim() || v.id.length > 160) throw new Error('Invalid gas giant ID')
  if (!Array.isArray(v.palette) || v.palette.length !== 5 || !v.palette.every(c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)))
    throw new Error('Gas giants need five valid palette colours')
  if (!Array.isArray(v.storms) || v.storms.length > MAX_GAS_STORMS) throw new Error('Gas giants support at most ten storms')
  const storms = v.storms.map(value => {
    const s = record(value)
    return Object.freeze({
      longitude: number(s.longitude, -Math.PI, Math.PI, 'storm longitude'),
      latitude: number(s.latitude, -1.3, 1.3, 'storm latitude'),
      width: number(s.width, 0.03, 0.6, 'storm width'),
      height: number(s.height, 0.02, 0.3, 'storm height'),
      twist: number(s.twist, -9, 9, 'storm twist'),
    })
  })
  return Object.freeze({
    schema: 1,
    kind: 'gas-giant',
    generator: GAS_GENERATOR,
    id: v.id,
    seed: number(v.seed, 0, 0xffffffff, 'seed', true),
    radius: number(v.radius, 0.5, 3, 'radius'),
    flowSeed: number(v.flowSeed, 0, 0xffffffff, 'flow seed', true),
    detailSeed: number(v.detailSeed, 0, 0xffffffff, 'detail seed', true),
    bands: number(v.bands, 4, 32, 'band count', true),
    turbulence: number(v.turbulence, 0, 1, 'turbulence'),
    contrast: number(v.contrast, 0.5, 1.5, 'contrast'),
    palette: Object.freeze([...v.palette]) as GasGiantDefinition['palette'],
    storms: Object.freeze(storms),
  })
}
/** Parse JSON text and validate a gas definition. */
export function decodeGasGiant(json: string): GasGiantDefinition {
  if (json.length > 12000) throw new Error('Gas giant definition is too large')
  return parseGasGiant(JSON.parse(json) as unknown)
}
/** Validate a gas definition and serialize it in canonical form. */
export function serializeGasGiant(definition: GasGiantDefinition): string {
  return JSON.stringify(parseGasGiant(definition))
}

/**
 * A gas giant's storms from its seed: 4 to 8 by default, or `count` (0 to 10).
 * Each storm's place and size depend only on the seed and its index, so a
 * different count keeps the storms both lists share.
 */
export function seededGasStorms(seed: number, count?: number): GasStorm[] {
  const random = (name: string) => seedFor(seed, `gas-v1:${name}`) / 4294967296
  const total = count ?? 4 + Math.floor(random('storm-count') * 5)
  if (!Number.isInteger(total) || total < 0 || total > MAX_GAS_STORMS) throw new Error('Gas giants support at most ten storms')
  const storms: GasStorm[] = []
  for (let i = 0; i < total; i++) {
    // One recognisable major vortex, with smaller systems in independent latitude belts.
    const major = i === 0
    storms.push({
      longitude: (random(`storm-${i}-lon`) * 2 - 1) * Math.PI,
      latitude: (random(`storm-${i}-lat`) * 2 - 1) * 0.98,
      width: major ? 0.27 + random('major-width') * 0.14 : 0.065 + random(`storm-${i}-width`) * 0.1,
      height: major ? 0.105 + random('major-height') * 0.045 : 0.03 + random(`storm-${i}-height`) * 0.04,
      twist: (random(`storm-${i}-spin`) < 0.5 ? -1 : 1) * (3.5 + random(`storm-${i}-twist`) * 3),
    })
  }
  return storms
}

/** Create and validate a resolved gas definition from a seed, ID and optional palette/radius. */
export function createGasGiant(options: { id: string; seed: number; radius?: number; palette?: GasPalette }): GasGiantDefinition {
  const seed = number(options.seed, 0, 0xffffffff, 'seed', true)
  const random = (name: string) => seedFor(seed, `gas-v1:${name}`) / 4294967296
  const families = Object.keys(GAS_PALETTES) as GasPalette[]
  const family = options.palette ?? families[Math.floor(random('palette') * families.length)]
  if (!Object.hasOwn(GAS_PALETTES, family)) throw new Error('Unknown gas palette')
  const storms = seededGasStorms(seed)
  return parseGasGiant({
    schema: 1,
    kind: 'gas-giant',
    generator: GAS_GENERATOR,
    id: options.id,
    seed,
    radius: options.radius ?? 2,
    flowSeed: seedFor(seed, 'gas-v1:flow'),
    detailSeed: seedFor(seed, 'gas-v1:detail'),
    bands: 8 + Math.floor(random('bands') * 15),
    turbulence: 0.32 + random('turbulence') * 0.52,
    contrast: 0.9 + random('contrast') * 0.3,
    palette: [...GAS_PALETTES[family].colors],
    storms,
  })
}
