import * as THREE from 'three'
import { createPlanetBody, isStarBody, type StarBody, isGasBody, parsePlanetBody, type PlanetBody } from './generator/body.js'
import { parsePlanetDefinition, type PlanetDefinition } from './generator/definition.js'
import { parseGasGiant, seededGasStorms, type GasGiantDefinition } from './generator/gasDefinition.js'
import { plateCount } from './generator/tectonic.js'
import { seedFor } from './generator/noise.js'
import { PLANET_PALETTES } from './config/planetClimates.js'
import type { PlanetStyle } from './surface/style.js'
import { defaultPlanetStyle, kindStyle, styleFor, worldKind, WORLD_KINDS } from './kinds.js'
import { parseWorld, WorldError, type ColorKey, type NumberKey, type RingBand, type WorldDescription } from './world.js'

type Rgb = readonly [number, number, number]

/** Seconds of clock time per turn at spin 1. */
export const DAY_SECONDS = 2400

/** Everything a planet system is built from, resolved from a description. */
export type ResolvedWorld = Readonly<{
  world: WorldDescription
  body: PlanetBody | StarBody
  style: PlanetStyle
  /** Colours that are only uniforms or companions, in linear light. */
  clouds: Rgb
  sun: Rgb
  moonTint?: Rgb
  moons: number
  moonSize: number
  moonDistance: number
  rings: readonly RingBand[]
  /** Radians. */
  axisTilt: number
  axisLongitude: number
  /** Radians per second of clock time. */
  spinRate: number
  spinPhase: number
  /** Multiplies the fill light on the planet, its clouds, moons and rings; 0 is black. */
  ambient: number
  /** Unit vector toward the sun in world space, from sunAzimuth and sunElevation: +z at 0°, +x at 90°, +y up. */
  sunDirection: readonly [number, number, number]
  /** The value every field and colour would have without its override. */
  defaults: Readonly<Record<NumberKey, number> & { colors: Record<ColorKey, string> }>
}>

/** Linear RGB from a #rrggbb colour. */
export function linearFromHex(hex: string): Rgb {
  const c = new THREE.Color(hex)
  return [c.r, c.g, c.b]
}
/** #rrggbb from linear RGB, clamped to the displayable range. */
export function hexFromLinear(rgb: Rgb): string {
  const c = new THREE.Color().setRGB(
    ...(rgb.map(v => THREE.MathUtils.clamp(v, 0, 1)) as [number, number, number]),
    THREE.LinearSRGBColorSpace,
  )
  return `#${c.getHexString()}`
}
const peak = (rgb: Rgb): Rgb => {
  const top = Math.max(...rgb, 1e-4)
  return [rgb[0] / top, rgb[1] / top, rgb[2] / top]
}

const pick = (seed: number, label: string, [min, max]: readonly [number, number]) =>
  Math.round((min + ((max - min) * seedFor(seed, `world-v1:${label}`)) / 4294967296) * 10000) / 10000

/** The world's body before overrides of colour or climate. */
function baseBody(world: WorldDescription): PlanetBody | StarBody {
  const kind = worldKind(world.kind)!,
    style = kindStyle(kind, world.style)
  if (kind.body === 'star') return { kind: 'star', seed: world.seed, radius: 1, ...style.star! }
  const id = `${kind.id}-${world.seed}`
  if (kind.body === 'gas') return createPlanetBody({ id, seed: world.seed, gas: style.palette })
  const base = createPlanetBody({ id, seed: world.seed, family: kind.family }) as PlanetDefinition
  const climate = style.climate ?? {}
  return parsePlanetDefinition({
    ...base,
    terrain: { ...base.terrain, sea: climate.sea ? pick(world.seed, 'sea', climate.sea) : base.terrain.sea },
    climate: {
      ...base.climate,
      warmth: climate.warmth ? pick(world.seed, 'warmth', climate.warmth) : base.climate.warmth,
      wetness: climate.moisture ? pick(world.seed, 'moisture', climate.moisture) : base.climate.wetness,
    },
    palette: style.landPalette === undefined ? base.palette : PLANET_PALETTES[kind.family!][style.landPalette],
  })
}

const LAND_COLORS = ['desert', 'grass', 'forest', 'jungle', 'tundra', 'rock', 'snow', 'ocean'] as const
const BAND_COLORS = ['band1', 'band2', 'band3', 'band4', 'storm'] as const
/** Colours the shader fixes; shown in linear light as the pickers' defaults. */
const SHADER_COLORS = { shallows: [0.1, 0.62, 0.6], tar: [0.055, 0.036, 0.02], cities: [1, 0.55, 0.2], lava: [1, 0.32, 0.06] } as const
const MOON_TINT: Rgb = [0.66, 0.66, 0.66]

function applyBody(base: PlanetBody | StarBody, world: WorldDescription): PlanetBody | StarBody {
  const colors = world.colors ?? {}
  if (isStarBody(base))
    return {
      ...base,
      color: colors.star ?? base.color,
      intensity: world.intensity ?? base.intensity,
      corona: world.corona ?? base.corona,
      rays: world.rays ?? base.rays,
    }
  if (isGasBody(base)) {
    const palette = BAND_COLORS.map((key, index) => colors[key] ?? base.palette[index]) as unknown as GasGiantDefinition['palette']
    return parseGasGiant({
      ...base,
      bands: world.bands ?? base.bands,
      turbulence: world.turbulence ?? base.turbulence,
      contrast: world.contrast ?? base.contrast,
      storms: world.stormCount === undefined ? base.storms : seededGasStorms(base.seed, world.stormCount),
      palette,
    })
  }
  return parsePlanetDefinition({
    ...base,
    terrain: { ...base.terrain, sea: world.seaLevel ?? base.terrain.sea, ...(world.plates === undefined ? {} : { plates: world.plates }) },
    climate: { ...base.climate, warmth: world.warmth ?? base.climate.warmth, wetness: world.moisture ?? base.climate.wetness },
    clouds: { ...base.clouds, coverage: world.cloudCover ?? base.clouds.coverage },
    palette: Object.fromEntries(LAND_COLORS.map(key => [key, colors[key] ?? base.palette[key]])),
  })
}

/**
 * Resolve a world and its look. An optional saved body supplies geography, ignoring
 * world generator overrides; palette colours still apply. A mismatched body or a saved planet supplied for a star throws WorldError.
 * Pass a body alone for its family's or gas palette's plain look and default companions.
 */
export function resolveWorld(input: WorldDescription | PlanetBody, savedBody?: PlanetBody): ResolvedWorld {
  const bodyOnly = input && typeof input === 'object' && ('schemaVersion' in input || 'schema' in input)
  const saved = savedBody ?? (bodyOnly ? (input as PlanetBody) : undefined)
  const validated = saved && parsePlanetBody(saved)
  const world = parseWorld(
    bodyOnly
      ? {
          kind:
            validated && !isGasBody(validated)
              ? WORLD_KINDS.find(kind => 'family' in kind && kind.family === validated.family)!.id
              : 'giant',
          seed: validated!.seed,
        }
      : input,
  )
  const kind = worldKind(world.kind)!,
    kindDefault = kindStyle(kind, world.style)
  if (validated && kind.body !== (isGasBody(validated) ? 'gas' : 'solid'))
    throw new WorldError(`body type contradicts kind "${world.kind}"`)
  const base = validated ?? baseBody(world)
  const body = applyBody(base, validated ? { kind: world.kind, seed: world.seed, colors: world.colors } : world)
  const plain = bodyOnly && !isStarBody(base) ? defaultPlanetStyle(base) : styleFor(base, kindDefault),
    dressed = bodyOnly && !isStarBody(body) ? defaultPlanetStyle(body) : styleFor(body, kindDefault)
  const colors = world.colors ?? {}
  const style: PlanetStyle = {
    look: {
      ...dressed.look,
      liquid: world.liquid ?? dressed.look.liquid,
      cloudTint: colors.clouds ? linearFromHex(colors.clouds) : dressed.look.cloudTint,
      storminess: world.storms ?? dressed.look.storminess,
      windSpeed: world.windSpeed ?? dressed.look.windSpeed,
      weatherChange: world.weatherChange ?? dressed.look.weatherChange,
      glacial: world.ice ?? dressed.look.glacial,
      desert: world.desert ?? dressed.look.desert,
      vegetation: world.vegetation ?? dressed.look.vegetation,
      dust: world.dust ?? dressed.look.dust,
    },
    night: {
      ...dressed.night,
      aurora: world.aurora ?? dressed.night.aurora,
      auroraSpread: world.auroraSpread ?? dressed.night.auroraSpread,
      auroraWidth: world.auroraWidth ?? dressed.night.auroraWidth,
      auroraMotion: world.auroraMotion ?? dressed.night.auroraMotion,
      auroraBase: colors.aurora ? linearFromHex(colors.aurora) : dressed.night.auroraBase,
      auroraTop: colors.auroraTop ? linearFromHex(colors.auroraTop) : dressed.night.auroraTop,
      cities: world.cityLights ?? dressed.night.cities,
      clustering: world.cityClustering ?? dressed.night.clustering,
      lava: world.lava ?? dressed.night.lava,
      lightning: world.lightning ?? dressed.night.lightning,
      shallowsStrength: world.shallowGlow ?? dressed.night.shallowsStrength,
      // Glowing seas take the hue of the shallow sea when it is chosen, at full brightness.
      shallows: colors.shallows ? peak(linearFromHex(colors.shallows)) : dressed.night.shallows,
    },
    grade: dressed.grade,
    air: {
      ...dressed.air,
      density: world.airDensity ?? dressed.air.density,
      scatter: colors.air ? peak(linearFromHex(colors.air)) : dressed.air.scatter,
    },
    gas: {
      turbulence: world.streaks ?? dressed.gas.turbulence,
      ice: world.haze ?? dressed.gas.ice,
      thermal: world.glow ?? dressed.gas.thermal,
    },
    colours: {
      lava: colors.lava ? linearFromHex(colors.lava) : undefined,
      tar: colors.tar ? linearFromHex(colors.tar) : undefined,
      shallows: colors.shallows ? linearFromHex(colors.shallows) : undefined,
      cities: colors.cities ? linearFromHex(colors.cities) : undefined,
      sun: colors.sun ? linearFromHex(colors.sun) : undefined,
    },
  }
  const random = (label: string) => seedFor(world.seed, `world-v1:${label}`) / 4294967296
  const defaultTilt = Math.round(5 + random('tilt') * 25)
  const azimuth = THREE.MathUtils.degToRad(world.sunAzimuth ?? 70),
    elevation = THREE.MathUtils.degToRad(world.sunElevation ?? 12)
  const defaultColors = {} as Record<ColorKey, string>
  if (isStarBody(base)) defaultColors.star = base.color
  else if (isGasBody(base)) BAND_COLORS.forEach((key, index) => (defaultColors[key] = base.palette[index]))
  else {
    for (const key of LAND_COLORS) defaultColors[key] = base.palette[key]
    for (const [key, value] of Object.entries(SHADER_COLORS)) defaultColors[key as ColorKey] = hexFromLinear(value)
    defaultColors.aurora = hexFromLinear(plain.night.auroraBase)
    defaultColors.auroraTop = hexFromLinear(plain.night.auroraTop)
    defaultColors.air = hexFromLinear(plain.air.scatter)
    defaultColors.clouds = hexFromLinear(plain.look.cloudTint)
  }
  defaultColors.sun = '#ffffff'
  defaultColors.moons = hexFromLinear(MOON_TINT)
  const defaults = {
    seaLevel: 'terrain' in base ? base.terrain.sea : 0,
    warmth: 'terrain' in base ? base.climate.warmth : 0,
    moisture: 'terrain' in base ? base.climate.wetness : 0,
    cloudCover: 'terrain' in base ? base.clouds.coverage : 0,
    storms: plain.look.storminess,
    windSpeed: plain.look.windSpeed,
    weatherChange: plain.look.weatherChange,
    ice: dressed.look.glacial,
    desert: dressed.look.desert,
    vegetation: dressed.look.vegetation,
    dust: dressed.look.dust,
    airDensity: plain.air.density,
    aurora: plain.night.aurora,
    auroraSpread: plain.night.auroraSpread,
    auroraWidth: plain.night.auroraWidth,
    auroraMotion: plain.night.auroraMotion,
    cityLights: plain.night.cities,
    cityClustering: plain.night.clustering,
    lava: plain.night.lava,
    lightning: plain.night.lightning,
    shallowGlow: plain.night.shallowsStrength,
    bands: 'bands' in base ? base.bands : 0,
    turbulence: 'bands' in base ? base.turbulence : 0,
    contrast: 'bands' in base ? base.contrast : 0,
    plates: 'terrain' in base ? plateCount(base) : 0,
    stormCount: 'bands' in base ? base.storms.length : 0,
    streaks: plain.gas.turbulence,
    haze: plain.gas.ice,
    glow: plain.gas.thermal,
    intensity: isStarBody(base) ? base.intensity : 1,
    corona: isStarBody(base) ? base.corona : 1,
    rays: isStarBody(base) ? base.rays : 0,
    axisTilt: defaultTilt,
    spin: 1,
    sunAzimuth: 70,
    sunElevation: 12,
    ambient: 1,
    moons: kind.body === 'star' ? 0 : kind.body === 'gas' ? 2 : 1,
    moonSize: 1,
    moonDistance: 1,
    colors: defaultColors,
  }
  return {
    world,
    body,
    style,
    clouds: style.look.cloudTint,
    sun: colors.sun ? linearFromHex(colors.sun) : [1, 1, 1],
    moonTint: colors.moons ? linearFromHex(colors.moons) : undefined,
    moons: world.moons ?? defaults.moons,
    moonSize: world.moonSize ?? 1,
    moonDistance: world.moonDistance ?? 1,
    rings: world.rings ?? [],
    axisTilt: THREE.MathUtils.degToRad(world.axisTilt ?? defaultTilt),
    axisLongitude: random('axis') * Math.PI * 2,
    spinRate: ((world.spin ?? 1) * Math.PI * 2) / DAY_SECONDS,
    spinPhase: random('spin') * Math.PI * 2,
    ambient: world.ambient ?? 1,
    sunDirection: [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation)],
    defaults,
  }
}
