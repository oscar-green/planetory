import { identityOrientation, orientationText, readOrientation, type Orientation } from './orientation.js'
import { solarDefaults, solarLimits, type Solar } from './solar.js'
import {
  appliesTo,
  COLOR_FIELDS,
  newWorld,
  NUMBER_FIELDS,
  parseWorld,
  worldFromParams,
  worldToParams,
  type SurfaceQuality,
  type WorldDescription,
} from 'planetory'
import { LOOK_PARAMETERS, PLANET_FEATURES, type PlanetFeature } from './dev.js'

/** Camera framings: the planet's visible radius as a share of the view's half-height, and where the view centres. */
export const FRAMINGS = {
  globe: { label: 'Globe', fill: 0.72, centre: [0, 0] },
  close: { label: 'Close', fill: 2.1, centre: [0.5, 0.3] },
  horizon: { label: 'Horizon', fill: 1.35, centre: [0.45, 0.85] },
  night: { label: 'Night side', fill: 0.72, centre: [0, 0] },
  wide: { label: 'Wide', fill: 0.18, centre: [0, 0] },
  moon: { label: 'Moon', fill: 0, centre: [0, 0] },
} as const
export type Framing = keyof typeof FRAMINGS

/** Night starts with the sun behind the planet. */
export function shownWorld({ view, world }: Pick<Settings, 'view' | 'world'>): WorldDescription {
  return view === 'night' && world.kind !== 'star' ? { ...world, sunAzimuth: 160, sunElevation: 8 } : world
}

export type Settings = {
  world: WorldDescription
  view: Framing
  time: number
  playing: boolean
  speed: number
  solar: Solar
  quality: SurfaceQuality
  sky: boolean
  orientation: Orientation
  zoom: number
  off: PlanetFeature[]
  parameters: Record<string, number>
}

export const QUALITIES = ['low', 'medium', 'high'] as const satisfies readonly SurfaceQuality[]
export function readQuality(q: URLSearchParams): SurfaceQuality {
  return QUALITIES.find(value => value === q.get('quality')) ?? 'high'
}

export const DEFAULT_KIND = 'continents'
export function defaults(): Settings {
  return {
    world: newWorld(DEFAULT_KIND, 1),
    view: 'globe',
    time: 0,
    playing: true,
    speed: 3,
    solar: { ...solarDefaults },
    quality: 'high',
    sky: true,
    orientation: identityOrientation(),
    zoom: 1,
    off: [],
    parameters: {},
  }
}
const finite = (q: URLSearchParams, key: string, fallback: number, min: number, max: number) => {
  const value = Number(q.get(key))
  return q.has(key) && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}
const VIEW_KEYS = ['view', 'time', 'speed', 'zoom', 'q', 'quality', 'play', 'sky', 'off', ...Object.keys(solarDefaults)]

/** Settings from an address bar. A broken world falls back to the default one and reports why. */
export function readSettings(search: string): Settings & { problem?: string } {
  const q = new URLSearchParams(search),
    s: Settings & { problem?: string } = defaults()
  const worldParams = new URLSearchParams([...q].filter(([key]) => !VIEW_KEYS.includes(key) && !key.startsWith('p.')))
  if (worldParams.has('kind'))
    try {
      s.world = worldFromParams(worldParams)
    } catch (error) {
      s.problem = error instanceof Error ? error.message : String(error)
    }
  // Older Lab links used one playback multiplier for both weather clocks.
  if (q.has('p.weatherSpeed') && !s.problem && appliesTo({ applies: 'solid' }, s.world.kind)) {
    const speed = finite(q, 'p.weatherSpeed', 1, 0, 3)
    s.world = { ...s.world, windSpeed: s.world.windSpeed ?? speed, weatherChange: s.world.weatherChange ?? Math.min(2, speed) }
  }
  const view = q.get('view')
  if (view && Object.hasOwn(FRAMINGS, view)) s.view = view as Framing
  s.time = finite(q, 'time', 0, 0, 1e9)
  s.speed = finite(q, 'speed', s.speed, 0.1, 10000)
  s.solar.orbit = q.get('orbit') === '1'
  s.solar.follow = q.get('follow') === '1'
  s.solar.day = finite(q, 'day', s.solar.day, 1, solarLimits.day)
  s.solar.year = finite(q, 'year', s.solar.year, 1, solarLimits.year)
  s.solar.spinOffset = finite(q, 'spinOffset', 0, 0, 1)
  s.solar.orbitOffset = finite(q, 'orbitOffset', 0, 0, 1)
  s.orientation = readOrientation(q.get('q'))
  s.zoom = finite(q, 'zoom', 1, 0.2, 8)
  if (q.has('play')) s.playing = q.get('play') === '1'
  s.sky = q.get('sky') !== '0'
  s.quality = readQuality(q)
  const off = q.get('off')?.split(',') ?? []
  s.off = PLANET_FEATURES.filter(f => off.includes('all') || off.includes(f.id)).map(f => f.id)
  for (const p of LOOK_PARAMETERS) {
    const value = finite(q, `p.${p.id}`, 1, p.min, p.max)
    if (value !== 1) s.parameters[p.id] = value
  }
  return s
}

/**
 * The shareable address-bar query. It always names the world, because an
 * address without one opens the wizard; other defaults are omitted.
 */
/** The address for these settings. The clock is kept only while paused: playing, it ticks, and the address should stay still. */
export function settingsQuery(s: Settings): URLSearchParams {
  const d = defaults(),
    q = worldToParams(s.world)
  for (const key of ['view', 'speed', 'zoom'] as const) if (s[key] !== d[key]) q.set(key, String(s[key]))
  for (const key of ['orbit', 'follow', 'day', 'year', 'spinOffset', 'orbitOffset'] as const)
    if (s.solar[key] !== solarDefaults[key]) q.set(key, String(Number(s.solar[key])))
  const orientation = orientationText(s.orientation)
  if (orientation !== '0,0,0,1') q.set('q', orientation)
  if (s.quality !== d.quality) q.set('quality', s.quality)
  if (!s.playing) q.set('play', '0')
  if (!s.playing && s.time) q.set('time', String(s.time))
  if (!s.sky) q.set('sky', '0')
  if (s.off.length)
    q.set(
      'off',
      PLANET_FEATURES.filter(f => s.off.includes(f.id))
        .map(f => f.id)
        .join(','),
    )
  for (const p of LOOK_PARAMETERS)
    if (s.parameters[p.id] !== undefined && s.parameters[p.id] !== 1) q.set(`p.${p.id}`, String(s.parameters[p.id]))
  return q
}

const fieldLabel = (key: string) =>
  NUMBER_FIELDS.find(f => f.key === key)?.label ??
  (key.startsWith('c.') ? `${COLOR_FIELDS.find(f => f.key === key.slice(2))?.label ?? key.slice(2)} colour` : undefined)

/** Changed settings as plain text, to paste into a message. */
export function copySettings(s: Settings): string {
  const q = settingsQuery(s),
    lines = ['Planetory']
  if (s.time) q.set('time', String(s.time))
  if (JSON.stringify(s.world) === JSON.stringify(defaults().world)) {
    q.delete('kind')
    q.delete('seed')
  }
  for (const [key, value] of q) {
    const p = LOOK_PARAMETERS.find(p => `p.${p.id}` === key)
    const label = p ? `${p.label} (${p.id})` : key === 'q' ? 'orientation (quaternion)' : (fieldLabel(key) ?? key)
    lines.push(`${label}: ${key.startsWith('c.') ? `#${value}` : value}${p ? ' × default' : ''}`)
  }
  return lines.length === 1 ? 'Planetory: all defaults.' : lines.join('\n')
}

/** Fields the frame applies without preparing the planet again. */
const LIVE_NUMBERS = new Set<string>(NUMBER_FIELDS.filter(f => f.live).map(f => f.key))
const LIVE_COLORS = new Set<string>(COLOR_FIELDS.filter(f => f.live).map(f => f.key))

/**
 * What a prepared frame was built from. Two settings with the same key share
 * a frame; live fields travel by message.
 */
export function preparationKey(s: Settings): string {
  const parsed = parseWorld(s.world)
  const world: Record<string, unknown> = { ...parsed }
  for (const key of LIVE_NUMBERS) delete world[key]
  if (world.kind === 'star') delete world.style
  delete world.rings
  const colors = Object.entries(parsed.colors ?? {})
  // The frame builds the colour-uniform program up front, so every live colour stays live.
  world.colors = Object.fromEntries(colors.filter(([key]) => !LIVE_COLORS.has(key)))
  return JSON.stringify({
    world,
    quality: s.quality,
    sky: s.sky,
    off: s.off,
    parameters: s.parameters,
  })
}

/** The frame's address: only what shader construction reads from the address bar. */
export function frameQuery(s: Settings): string {
  const q = new URLSearchParams({ lookTuning: '1', quality: s.quality })
  if (!s.sky) q.set('sky', '0')
  if (s.off.length) q.set('planetOff', s.off.join(','))
  for (const [id, value] of Object.entries(s.parameters)) q.set(`p.${id}`, String(value))
  return q.toString()
}
