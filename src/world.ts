import { PLATE_COUNT_RANGE } from './generator/definition.js'
import { MAX_GAS_STORMS } from './generator/gasDefinition.js'
import { WORLD_KINDS, worldKind, type KindId, type WorldKind } from './kinds.js'

/*
 * The world description: everything needed to build one planet system, as a
 * small flat JSON object. Only `format`, `version`, `kind` and `seed` are
 * required. Every other field is an override; when it is absent the kind,
 * its style and the seed decide. Version 1 fixes those defaults.
 *
 *   {
 *     "format": "planetory-world", "version": 1,
 *     "kind": "islands", "style": "stormy", "seed": 42,
 *     "seaLevel": 0.6, "plates": 9, "cloudCover": 0.3, "moons": 2,
 *     "rings": [{ "inner": 1.4, "outer": 2.1, "opacity": 0.6, "color": "#c8b89a" }],
 *     "colors": { "ocean": "#13677e", "clouds": "#fff4e0" }
 *   }
 */
/** The required world-description format marker. */
export const WORLD_FORMAT = 'planetory-world'
/** The supported authoring format version. */
export const WORLD_VERSION = 1

/** One coloured annulus. Radii are planet-radius multiples; outer must exceed inner. */
export type RingBand = { inner: number; outer: number; opacity: number; color: string }

/**
 * A world as plain JSON-safe data: a kind and a seed, plus any overrides of the
 * kind's defaults. `{ kind: 'islands', seed: 42 }` is a whole world. `format`
 * and `version` mark saved worlds; `parseWorld` and `worldToJson` add them.
 */
export type WorldDescription = {
  format?: typeof WORLD_FORMAT
  version?: typeof WORLD_VERSION
  kind: KindId
  /** One of the kind's starting styles; the first when absent. */
  style?: string
  seed: number
  rings?: RingBand[]
  colors?: Partial<Record<ColorKey, string>>
} & Partial<Record<NumberKey, number>> & { liquid?: 'water' | 'tar' }

type Applies = WorldKind['body'] | 'planet' | 'any'
/**
 * A numeric field. `live` fields change uniforms or companions only; others
 * re-prepare the planet. `unit` is how the lab shows the number.
 */
export type NumberField = Readonly<{
  key: string
  label: string
  help: string
  group: 'climate' | 'surface' | 'night' | 'giant' | 'body' | 'moons'
  applies: Applies
  min: number
  max: number
  step: number
  live: boolean
  integer?: boolean
  unit?: string
}>

/** Numeric field limits, units, labels, applicable bodies and live-edit flags. */
export const NUMBER_FIELDS = [
  {
    key: 'seaLevel',
    label: 'Sea level',
    help: 'Height of the sea; higher drowns more land.',
    group: 'climate',
    applies: 'solid',
    min: 0.05,
    max: 0.75,
    step: 0.01,
    live: false,
  },
  {
    key: 'warmth',
    label: 'Temperature',
    help: 'Warmer worlds have less ice and more desert.',
    group: 'climate',
    applies: 'solid',
    min: 0.4,
    max: 1.3,
    step: 0.01,
    live: false,
  },
  {
    key: 'moisture',
    label: 'Moisture',
    help: 'Wetter worlds grow forest and jungle.',
    group: 'climate',
    applies: 'solid',
    min: 0.1,
    max: 0.9,
    step: 0.01,
    live: false,
  },
  {
    key: 'cloudCover',
    label: 'Cloud cover',
    help: 'Share of the sky under cloud.',
    group: 'climate',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'windSpeed',
    label: 'Wind speed',
    help: 'How fast clouds travel across the ground. At 0× they stay in place but can still form and fade.',
    group: 'climate',
    applies: 'solid',
    min: 0,
    max: 3,
    step: 0.05,
    live: true,
    unit: '×',
  },
  {
    key: 'weatherChange',
    label: 'Weather evolution',
    help: 'How quickly clouds form, change shape and fade. At 0× the wind can still carry and stretch them.',
    group: 'climate',
    applies: 'solid',
    min: 0,
    max: 2,
    step: 0.05,
    live: true,
    unit: '×',
  },
  {
    key: 'storms',
    label: 'Storminess',
    help: 'Size and number of storms. Set to 0 to turn storms off.',
    group: 'climate',
    applies: 'solid',
    min: 0,
    max: 3,
    step: 0.05,
    live: true,
  },
  {
    key: 'plates',
    label: 'Plates',
    help: 'Number of tectonic plates; the seed decides where they lie.',
    group: 'surface',
    applies: 'solid',
    min: PLATE_COUNT_RANGE[0],
    max: PLATE_COUNT_RANGE[1],
    step: 1,
    live: false,
    integer: true,
  },
  {
    key: 'ice',
    label: 'Glacier ice',
    help: 'Crevassed blue ice on snowfields and frozen seas.',
    group: 'surface',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'desert',
    label: 'Desert',
    help: 'Dry land as canyons, sand seas and salt flats.',
    group: 'surface',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'vegetation',
    label: 'Vegetation',
    help: 'How much of the biome map shows plant cover.',
    group: 'surface',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'dust',
    label: 'Dust storms',
    help: 'Drifting dust over dry land.',
    group: 'surface',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'airDensity',
    label: 'Air density',
    help: 'Thickness of the atmosphere and strength of its glow. Set to 0 for no atmospheric glow.',
    group: 'surface',
    applies: 'planet',
    min: 0,
    max: 2.5,
    step: 0.05,
    live: true,
  },
  {
    key: 'aurora',
    label: 'Auroras',
    help: 'Moving curtains of light around the magnetic poles. Look on the night side with air density above zero.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'auroraSpread',
    label: 'Aurora spread',
    help: 'How far the oval reaches from the magnetic pole. Higher values move the lights toward the equator.',
    group: 'night',
    applies: 'solid',
    min: 0.6,
    max: 1.5,
    step: 0.05,
    unit: '×',
    live: true,
  },
  {
    key: 'auroraWidth',
    label: 'Aurora width',
    help: 'Thickness of each luminous curtain. Narrow ribbons separate into fine strands and wide ones blend together.',
    group: 'night',
    applies: 'solid',
    min: 0.5,
    max: 2.5,
    step: 0.05,
    unit: '×',
    live: true,
  },
  {
    key: 'auroraMotion',
    label: 'Aurora motion',
    help: 'How far the curtains drift and swell. Set to 0 to hold them still relative to the planet.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: '×',
    live: true,
  },
  {
    key: 'cityLights',
    label: 'City lights',
    help: 'Lit cities along temperate coasts and lowlands.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'cityClustering',
    label: 'City clustering',
    help: 'Low spreads city light across towns and countryside; high packs it into dense cities.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'lava',
    label: 'Lava',
    help: 'Volcanoes feeding lava rivers and crusted molten seas; black basalt by day.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'lightning',
    label: 'Lightning',
    help: 'Flash rate inside thick storm cells.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 3,
    step: 0.05,
    live: true,
  },
  {
    key: 'shallowGlow',
    label: 'Glowing shallows',
    help: 'Bioluminescent seas fed by the rivers; the shallows colour tints them.',
    group: 'night',
    applies: 'solid',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'bands',
    label: 'Bands',
    help: 'Number of cloud bands.',
    group: 'giant',
    applies: 'gas',
    min: 4,
    max: 32,
    step: 1,
    live: false,
    integer: true,
  },
  {
    key: 'turbulence',
    label: 'Turbulence',
    help: 'How much the bands fold and mix.',
    group: 'giant',
    applies: 'gas',
    min: 0,
    max: 1,
    step: 0.01,
    live: false,
  },
  {
    key: 'contrast',
    label: 'Band contrast',
    help: 'Contrast between neighbouring bands.',
    group: 'giant',
    applies: 'gas',
    min: 0.5,
    max: 1.5,
    step: 0.01,
    live: true,
  },
  {
    key: 'stormCount',
    label: 'Storms',
    help: 'Number of long-lived storms; the seed decides where they sit.',
    group: 'giant',
    applies: 'gas',
    min: 0,
    max: MAX_GAS_STORMS,
    step: 1,
    live: false,
    integer: true,
  },
  {
    key: 'streaks',
    label: 'Fine streaks',
    help: 'Thin streaks and curls along the bands.',
    group: 'giant',
    applies: 'gas',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'haze',
    label: 'Haze',
    help: 'Ice-giant haze that softens the bands.',
    group: 'giant',
    applies: 'gas',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'glow',
    label: 'Night glow',
    help: 'Heat glow on the night side.',
    group: 'giant',
    applies: 'gas',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'intensity',
    label: 'Brightness',
    help: 'Light emitted by the surface and its corona.',
    group: 'body',
    applies: 'star',
    min: 0,
    max: 4,
    step: 0.05,
    live: true,
    unit: '×',
  },
  {
    key: 'corona',
    label: 'Glow',
    help: 'Strength of the smooth halo and bright rim around the star.',
    group: 'body',
    applies: 'star',
    min: 0,
    max: 3,
    step: 0.05,
    live: true,
    unit: '×',
  },
  {
    key: 'rays',
    label: 'Rays',
    help: 'Strength and reach of the rays above the surface. Set to 0 for a smooth glow.',
    group: 'body',
    applies: 'star',
    min: 0,
    max: 1,
    step: 0.01,
    live: true,
  },
  {
    key: 'axisTilt',
    label: 'Axis tilt',
    help: 'Tilt of the spin axis; rings and moons follow it.',
    group: 'body',
    applies: 'any',
    min: 0,
    max: 90,
    step: 1,
    live: true,
    unit: '°',
  },
  {
    key: 'spin',
    label: 'Spin speed',
    help: 'Turns per day; 1 is one turn every 40 minutes of clock time.',
    group: 'body',
    applies: 'any',
    min: 0,
    max: 20,
    step: 0.1,
    live: true,
    unit: '×',
  },
  {
    key: 'sunAzimuth',
    label: 'Sun direction',
    help: 'Where the sun stands around the planet, in world space: 0° is +z, 90° is +x.',
    group: 'body',
    applies: 'planet',
    min: -180,
    max: 180,
    step: 1,
    live: true,
    unit: '°',
  },
  {
    key: 'sunElevation',
    label: 'Sun height',
    help: 'How far the sun stands above (+y) or below the horizontal.',
    group: 'body',
    applies: 'planet',
    min: -80,
    max: 80,
    step: 1,
    live: true,
    unit: '°',
  },
  {
    key: 'ambient',
    label: 'Ambient light',
    help: 'Starlight and skyglow on the night side, moons and rings; 0 leaves the night black but for its own lights.',
    group: 'body',
    applies: 'planet',
    min: 0,
    max: 3,
    step: 0.01,
    live: true,
    unit: '×',
  },
  {
    key: 'moons',
    label: 'Moons',
    help: 'Number of moons; their size and orbit follow the seed.',
    group: 'moons',
    applies: 'planet',
    min: 0,
    max: 4,
    step: 1,
    live: true,
    integer: true,
  },
  {
    key: 'moonSize',
    label: 'Moon size',
    help: 'Multiplies every moon’s seeded size.',
    group: 'moons',
    applies: 'planet',
    min: 0.25,
    max: 4,
    step: 0.05,
    live: true,
    unit: '×',
  },
  {
    key: 'moonDistance',
    label: 'Moon distance',
    help: 'Multiplies every moon’s seeded orbit radius; farther moons orbit more slowly.',
    group: 'moons',
    applies: 'planet',
    min: 0.5,
    max: 3,
    step: 0.05,
    live: true,
    unit: '×',
  },
] as const satisfies readonly NumberField[]
/** A supported numeric override in a world description. */
export type NumberKey = (typeof NUMBER_FIELDS)[number]['key']

/** Metadata for a colour control, including its body and live-edit flag. */
export type ColorField = Readonly<{
  key: string
  label: string
  group: 'land' | 'vegetation' | 'water' | 'sky' | 'night' | 'bands' | 'bodies'
  applies: Applies
  live: boolean
}>
/** Colour names, applicable bodies and whether edits can apply without generation. */
export const COLOR_FIELDS = [
  { key: 'desert', label: 'Desert', group: 'land', applies: 'solid', live: true },
  { key: 'tundra', label: 'Tundra', group: 'land', applies: 'solid', live: true },
  { key: 'rock', label: 'Rock', group: 'land', applies: 'solid', live: true },
  { key: 'snow', label: 'Snow and ice', group: 'land', applies: 'solid', live: true },
  { key: 'grass', label: 'Grassland', group: 'vegetation', applies: 'solid', live: true },
  { key: 'forest', label: 'Forest', group: 'vegetation', applies: 'solid', live: true },
  { key: 'jungle', label: 'Jungle', group: 'vegetation', applies: 'solid', live: true },
  { key: 'ocean', label: 'Deep sea', group: 'water', applies: 'solid', live: true },
  { key: 'shallows', label: 'Shallow sea', group: 'water', applies: 'solid', live: true },
  { key: 'tar', label: 'Tar', group: 'water', applies: 'solid', live: true },
  { key: 'air', label: 'Atmosphere', group: 'sky', applies: 'solid', live: true },
  { key: 'clouds', label: 'Clouds', group: 'sky', applies: 'solid', live: true },
  { key: 'aurora', label: 'Aurora base', group: 'night', applies: 'solid', live: true },
  { key: 'auroraTop', label: 'Aurora top', group: 'night', applies: 'solid', live: true },
  { key: 'cities', label: 'City lights', group: 'night', applies: 'solid', live: true },
  { key: 'lava', label: 'Lava', group: 'night', applies: 'solid', live: true },
  { key: 'band1', label: 'Dark band', group: 'bands', applies: 'gas', live: true },
  { key: 'band2', label: 'Middle band', group: 'bands', applies: 'gas', live: true },
  { key: 'band3', label: 'Light band', group: 'bands', applies: 'gas', live: true },
  { key: 'band4', label: 'Brightest band', group: 'bands', applies: 'gas', live: true },
  { key: 'storm', label: 'Storms', group: 'bands', applies: 'gas', live: true },
  { key: 'star', label: 'Star', group: 'bodies', applies: 'star', live: true },
  { key: 'sun', label: 'Sunlight', group: 'bodies', applies: 'planet', live: true },
  { key: 'moons', label: 'Moons', group: 'bodies', applies: 'planet', live: true },
] as const satisfies readonly ColorField[]
/** A supported key inside `WorldDescription.colors`. */
export type ColorKey = (typeof COLOR_FIELDS)[number]['key']

/** Maximum number of authored ring bands accepted by validation. */
export const MAX_RING_BANDS = 4
/** Accepted inner radius, outer radius and opacity ranges for ring bands. */
export const RING_LIMITS = { inner: [1.05, 4], outer: [1.1, 4.5], opacity: [0, 1] } as const

/** An invalid world description; the message names the field and the rule. */
export class WorldError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorldError'
  }
}

const HEX = /^#[0-9a-f]{6}$/
const describe = (value: unknown) => (typeof value === 'string' ? `"${value.slice(0, 40)}"` : String(value))
const range = (field: { min: number; max: number }) => `from ${field.min} to ${field.max}`

/** Return the body type for a known kind ID. */
export function kindBody(kind: KindId): WorldKind['body'] {
  return worldKind(kind)!.body
}
/** Whether a numeric or colour field applies to this kind; use it to filter controls. */
export const appliesTo = (field: { applies: Applies }, kind: KindId) =>
  field.applies === 'any' || field.applies === kindBody(kind) || (field.applies === 'planet' && kindBody(kind) !== 'star')

function colour(value: unknown, label: string) {
  if (typeof value !== 'string' || !HEX.test(value.toLowerCase()))
    throw new WorldError(`${label} must be a colour like "#3a6b8c" (got ${describe(value)})`)
  return value.toLowerCase()
}

/**
 * Validate and normalise a world description. Keys come out in a fixed order
 * with `format` and `version` first, colours in lower case. Errors name the
 * first field at fault.
 */
export function parseWorld(value: unknown): WorldDescription {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorldError('A world description must be a JSON object')
  const v = value as Record<string, unknown>
  // A world written by hand needs neither; a saved one must be one this reader understands.
  if (v.format !== undefined && v.format !== WORLD_FORMAT)
    throw new WorldError(`format must be "${WORLD_FORMAT}" (got ${describe(v.format)})`)
  if (v.version !== undefined && v.version !== WORLD_VERSION)
    throw new WorldError(`version ${describe(v.version)} is not supported; this reader understands version ${WORLD_VERSION}`)
  const known = new Set(['format', 'version', 'kind', 'style', 'seed', 'liquid', 'rings', 'colors', ...NUMBER_FIELDS.map(f => f.key)])
  for (const key of Object.keys(v)) if (!known.has(key)) throw new WorldError(`Unknown field "${key}"`)
  const kind = typeof v.kind === 'string' ? worldKind(v.kind) : undefined
  if (!kind) throw new WorldError(`kind must be one of ${WORLD_KINDS.map(k => k.id).join(', ')} (got ${describe(v.kind)})`)
  const world: WorldDescription = { format: WORLD_FORMAT, version: WORLD_VERSION, kind: kind.id, seed: 0 }
  if (v.style !== undefined) {
    if (typeof v.style !== 'string' || !kind.styles.some(s => s.id === v.style))
      throw new WorldError(`style must be one of ${kind.styles.map(s => s.id).join(', ')} for ${kind.id} (got ${describe(v.style)})`)
    if (v.style !== kind.styles[0].id) world.style = v.style
  }
  if (typeof v.seed !== 'number' || !Number.isInteger(v.seed) || v.seed < 0 || v.seed > 0xffffffff)
    throw new WorldError(`seed must be a whole number from 0 to 4294967295 (got ${describe(v.seed)})`)
  world.seed = v.seed
  for (const field of NUMBER_FIELDS as readonly NumberField[]) {
    const n = v[field.key]
    if (n === undefined) continue
    if (!appliesTo(field, kind.id)) throw new WorldError(`${field.key} does not apply to ${kind.label.toLowerCase()} worlds`)
    if (typeof n !== 'number' || !Number.isFinite(n) || n < field.min || n > field.max || (field.integer && !Number.isInteger(n)))
      throw new WorldError(`${field.key} must be ${field.integer ? 'a whole number' : 'a number'} ${range(field)} (got ${describe(n)})`)
    ;(world as Record<string, unknown>)[field.key] = n
  }
  if (v.liquid !== undefined) {
    if (kind.body !== 'solid') throw new WorldError(`liquid does not apply to ${kind.label.toLowerCase()} worlds`)
    if (v.liquid !== 'water' && v.liquid !== 'tar') throw new WorldError(`liquid must be "water" or "tar" (got ${describe(v.liquid)})`)
    world.liquid = v.liquid
  }
  if (v.rings !== undefined) {
    if (kind.body === 'star') throw new WorldError('rings do not apply to stars')
    if (!Array.isArray(v.rings) || v.rings.length > MAX_RING_BANDS)
      throw new WorldError(`rings must be a list of at most ${MAX_RING_BANDS} bands`)
    world.rings = v.rings.map((band: unknown, index) => {
      const label = `rings[${index}]`
      if (!band || typeof band !== 'object') throw new WorldError(`${label} must be an object with inner, outer, opacity and color`)
      const b = band as Record<string, unknown>
      for (const key of Object.keys(b))
        if (!['inner', 'outer', 'opacity', 'color'].includes(key)) throw new WorldError(`${label} has an unknown field "${key}"`)
      const number = (key: keyof typeof RING_LIMITS) => {
        const [min, max] = RING_LIMITS[key]
        if (typeof b[key] !== 'number' || !Number.isFinite(b[key]) || b[key] < min || b[key] > max)
          throw new WorldError(`${label}.${key} must be a number from ${min} to ${max} (got ${describe(b[key])})`)
        return b[key]
      }
      const result = {
        inner: number('inner'),
        outer: number('outer'),
        opacity: number('opacity'),
        color: colour(b.color, `${label}.color`),
      }
      if (result.outer <= result.inner) throw new WorldError(`${label}.outer must be larger than inner`)
      return result
    })
  }
  if (v.colors !== undefined) {
    if (!v.colors || typeof v.colors !== 'object' || Array.isArray(v.colors))
      throw new WorldError('colors must be an object of named colours')
    const colors: Partial<Record<ColorKey, string>> = {}
    const given = v.colors as Record<string, unknown>
    for (const key of Object.keys(given)) {
      const field = (COLOR_FIELDS as readonly ColorField[]).find(f => f.key === key)
      if (!field) throw new WorldError(`colors has an unknown colour "${key}"`)
      if (!appliesTo(field, kind.id)) throw new WorldError(`colors.${key} does not apply to ${kind.label.toLowerCase()} worlds`)
    }
    for (const field of COLOR_FIELDS)
      if (given[field.key] !== undefined) colors[field.key] = colour(given[field.key], `colors.${field.key}`)
    if (Object.keys(colors).length) world.colors = colors
  }
  return world
}

/** The JSON text of a world: validated, fixed key order, overrides only. */
export function worldToJson(world: WorldDescription): string {
  return JSON.stringify(parseWorld(world), null, 2)
}

/**
 * Parse and validate JSON text, bounded to 20,000 characters. Throws `WorldError` naming the first
 * invalid field.
 */
export function worldFromJson(text: string): WorldDescription {
  if (text.length > 20000) throw new WorldError('A world description is at most 20000 characters')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new WorldError('This is not valid JSON')
  }
  return parseWorld(value)
}

/**
 * Shorthand for `parseWorld({ kind, seed, style })`: a validated world of a kind, with no
 * overrides. Optional style must belong to that kind.
 */
export function newWorld(kind: KindId, seed = 1, style?: string): WorldDescription {
  return parseWorld({ kind, seed, ...(style ? { style } : {}) })
}

/** Drop the overrides a kind does not take, for switching kinds without losing the rest. */
export function changeKind(world: WorldDescription, kind: KindId): WorldDescription {
  const next: Record<string, unknown> = { format: WORLD_FORMAT, version: WORLD_VERSION, kind, seed: world.seed }
  for (const field of NUMBER_FIELDS as readonly NumberField[])
    if (world[field.key as NumberKey] !== undefined && appliesTo(field, kind)) next[field.key] = world[field.key as NumberKey]
  if (world.rings && kindBody(kind) !== 'star') next.rings = world.rings
  const colors = Object.fromEntries(
    Object.entries(world.colors ?? {}).filter(([key]) =>
      appliesTo(
        COLOR_FIELDS.find(f => f.key === key)!,
        kind,
      ),
    ),
  )
  if (Object.keys(colors).length) next.colors = colors
  if (world.liquid && kindBody(kind) === 'solid') next.liquid = world.liquid
  return parseWorld(next)
}

/*
 * Compact address-bar form: `kind`, `style`, `seed`, numbers under their own
 * names, `liquid`, colours as `c.<name>=rrggbb` and ring bands as
 * `rings=inner:outer:opacity:rrggbb,...`. Absent means default, as in JSON.
 */
/**
 * Encode a validated world into URL parameters. Camera and renderer settings are not included.
 * Unrelated URL parameters are ignored when decoding.
 */
export function worldToParams(world: WorldDescription): URLSearchParams {
  const w = parseWorld(world),
    q = new URLSearchParams()
  q.set('kind', w.kind)
  if (w.style) q.set('style', w.style)
  q.set('seed', String(w.seed))
  for (const field of NUMBER_FIELDS) if (w[field.key] !== undefined) q.set(field.key, String(w[field.key]))
  if (w.liquid) q.set('liquid', w.liquid)
  for (const field of COLOR_FIELDS) if (w.colors?.[field.key]) q.set(`c.${field.key}`, w.colors[field.key]!.slice(1))
  if (w.rings?.length) q.set('rings', w.rings.map(r => `${r.inner}:${r.outer}:${r.opacity}:${r.color.slice(1)}`).join(','))
  return q
}

/** Decode a world from URL parameters. Throws `WorldError` on invalid values. */
export function worldFromParams(q: URLSearchParams): WorldDescription {
  const value: Record<string, unknown> = { format: WORLD_FORMAT, version: WORLD_VERSION, kind: q.get('kind') ?? 'continents' }
  if (q.has('style')) value.style = q.get('style')
  value.seed = q.has('seed') ? Number(q.get('seed')) : 1
  for (const field of NUMBER_FIELDS) if (q.has(field.key)) value[field.key] = Number(q.get(field.key))
  if (q.has('liquid')) value.liquid = q.get('liquid')
  const colors: Record<string, string> = {}
  for (const field of COLOR_FIELDS) {
    const text = q.get(`c.${field.key}`)
    if (text !== null) colors[field.key] = `#${text}`
  }
  if (Object.keys(colors).length) value.colors = colors
  const rings = q.get('rings')
  if (rings)
    value.rings = rings.split(',').map(text => {
      const [inner, outer, opacity, color] = text.split(':')
      return { inner: Number(inner), outer: Number(outer), opacity: Number(opacity), color: `#${color}` }
    })
  return parseWorld(value)
}

export type { KindId, WorldKind }
