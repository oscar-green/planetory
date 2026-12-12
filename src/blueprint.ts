import { isStarBody, type StarBody, isGasBody } from './generator/body.js'
import type { PlanetDefinition } from './generator/definition.js'
import type { GasGiantDefinition } from './generator/gasDefinition.js'
import { createGasSampler } from './generator/gasAppearance.js'
import { generateSurfaceField } from './generator/surfaceField.js'
import { Batch, biomeWeights, iceCover, placePoints, plateOwner, surface, terrainPlan, type TerrainPlan } from './generator/tectonic.js'
import type { Direction } from './generator/topology.js'
import { airOptics } from './surface/airTables.js'
import { CYCLONE_SLOTS, cloudSeedOffset } from './surface/clouds.js'
import { scalarPixels, DETAIL_NOISE_SIZE } from './surface/detailNoise.js'
import { buildDrainage } from './surface/landMaps.js'
import { weatherStorms } from './surface/weatherSim.js'
import { moonLayout, PLANET_MOON_SALT, PLANET_RING_SALT, ringLayout, seededRandom } from './companions.js'
import { resolveWorld } from './resolve.js'
import type { WorldDescription } from './world.js'

/*
 * The blueprint of a world: the layers the renderer builds, as plain data
 * (typed arrays and numbers, no three.js objects), for drawings, maps and
 * explanations. It is computed from the same resolved world, generator and
 * seeded streams the renderer uses, so a blueprint and a rendered planet of
 * one description agree. Solid worlds take about a second on one thread; call
 * it from a worker.
 *
 * Conventions: a direction is a unit vector in the planet's own frame, y
 * toward the north pole. Longitude is atan2(z, x), latitude asin(y), both in
 * radians. Grids are equirectangular with values at texel centres: column x
 * is longitude ((x + 0.5) / width - 0.5) * 2π, row y is latitude
 * ((y + 0.5) / height - 0.5) * π, so row 0 is the far south.
 */
/** The format marker carried by every blueprint. */
export const BLUEPRINT_FORMAT = 'planetory-blueprint'
/** The blueprint data format version. */
export const BLUEPRINT_VERSION = 1

/** Values at texel centres of an equirectangular grid, `channels` per texel. */
export type BlueprintGrid = { width: number; height: number; channels: number; data: Float32Array }
/**
 * Polylines on the sphere. Line i runs over vertices starts[i] to
 * starts[i + 1] - 1; `points` holds longitude and latitude per vertex,
 * `values` one number per vertex, `tags` one number per line.
 */
export type Polylines = { points: Float32Array; values: Float32Array; starts: Uint32Array; tags: Float32Array }

/** The classification of a plate boundary's closing speed. */
export type BoundaryKind = 'convergent' | 'divergent' | 'transform'
/** The generator's own thresholds on the closing speed across a plate edge. */
export const boundaryKind = (convergence: number): BoundaryKind =>
  convergence > 0.06 ? 'convergent' : convergence < -0.06 ? 'divergent' : 'transform'

/** The channel order of blueprint biome weights. */
export const BIOMES = ['snow', 'tundra', 'rock', 'desert', 'grass', 'forest', 'jungle'] as const
/** One of the seven solid land biomes, in the order used by climate weights. */
export type BiomeName = (typeof BIOMES)[number]

/** A storm: centre direction, angular radius (radians) and its strength. The sign of `turn` is its sense of rotation. */
export type BlueprintStorm = {
  centre: Direction
  radius: number
  turn: 1 | -1
  strength: number
  kind: 'cyclone' | 'low' | 'oval'
  /** Gas storms are ovals: angular half-widths east and north. */
  size?: { east: number; north: number }
}
/** Wind on a grid: east and north components per texel, in radians per weather cycle (solid) or per simulated run (gas). */
export type BlueprintWind = BlueprintGrid
/** A moon's radius, orbit, phase and speed; lengths are multiples of planet radius. */
export type BlueprintMoon = {
  /** Planet radii. */
  radius: number
  /** Orbit radius in planet radii, in the equator plane. */
  orbit: number
  /** Angle along the orbit at clock time 0, and its rate in radians per second. */
  phase: number
  speed: number
}
/** A ring band with seeded gaps; radii are multiples of planet radius. */
export type BlueprintRing = {
  inner: number
  outer: number
  opacity: number
  color: string
  /** Seeded gaps: centre and width as fractions across the band, depth as lost opacity. */
  gaps: { centre: number; width: number; depth: number }[]
}

type Common = {
  format: typeof BLUEPRINT_FORMAT
  version: typeof BLUEPRINT_VERSION
  world: WorldDescription
  seed: number
  /** The body's radius in the generator's units. */
  radius: number
  /**
   * How the planet is turned, as the renderer turns it at clock time t: the
   * matrix Rz(axisLongitude) · Rx(axisTilt) · Ry(spinPhase + t · spinRate)
   * takes planet directions to the system's frame, which is world space
   * until the host turns `system.scene`. Rings and moons lie in the equator:
   * the same matrix without spin.
   */
  axis: { tilt: number; longitude: number; spinPhase: number; spinRate: number }
  /** Toward the world's own sun, in world space. */
  sun: Direction
  /** Rayleigh scale height in planet radii, and density (1 is Earth-like). */
  air: { scaleHeight: number; density: number }
  moons: BlueprintMoon[]
  rings: BlueprintRing[]
  timings: Record<string, number>
}
/**
 * Solid height, coastline, plate, climate, drainage and approximate weather layers, plus common
 * placement data.
 */
export type SolidBlueprint = Common & {
  body: 'solid'
  seaLevel: number
  /** Share of the surface above the sea, by area. */
  landShare: number
  /** Elevation, 512 x 256, in the units of `seaLevel`. */
  height: BlueprintGrid
  coastline: Polylines
  plates: {
    count: number
    /** Per plate: centre direction (xyz), Euler pole times angular speed (xyz), continental crust (1) or oceanic (0). */
    centre: Float32Array
    spin: Float32Array
    continental: Uint8Array
    /** The owning plate per texel of the 256 x 128 climate grid. */
    owner: Uint8Array
    /** Each plate's outline, tagged with the plate; `values` is the closing speed across the edge (see `boundaryKind`). */
    outlines: Polylines
    /** Share of plate edge length of each kind. */
    edges: Record<BoundaryKind, number>
  }
  climate: {
    /** 256 x 128: temperature and moisture (0 to 1) and the seven biome weights (order `BIOMES`; all zero at sea). */
    temperature: BlueprintGrid
    moisture: BlueprintGrid
    biomes: BlueprintGrid
    /** 1 where the sea freezes, per texel of the climate grid. */
    seaIce: BlueprintGrid
  }
  drainage: {
    /** Rivers from source to mouth; `values` is flow strength (0 to 1). */
    rivers: Polylines
    lakes: Polylines
  }
  weather: {
    cloudCover: number
    storminess: number
    storms: BlueprintStorm[]
    /** 128 x 64, two channels (east, north). */
    wind: BlueprintWind
  }
}
/** Gas brightness, jets, storms and approximate wind, plus common placement and companion data. */
export type GasBlueprint = Common & {
  body: 'gas'
  bands: number
  turbulence: number
  contrast: number
  /** Cloud-top brightness (0 to 1), 512 x 256, from the generator's own colour sampler. */
  brightness: BlueprintGrid
  /** Zonal jets between latitudes (radians), eastward (1) or westward (-1), with peak angular speed. */
  jets: { south: number; north: number; direction: 1 | -1; speed: number }[]
  storms: BlueprintStorm[]
  /** 128 x 64, two channels (east, north): jets and storm vortices. */
  wind: BlueprintWind
}
/** The resolved emission of a star, with its placement and spin. */
export type StarBlueprint = Common & { body: 'star' } & Pick<StarBody, 'color' | 'intensity' | 'corona' | 'rays'>
/** A solid, gas or star blueprint. Check `body` before accessing body-specific layers. */
export type Blueprint = SolidBlueprint | GasBlueprint | StarBlueprint
/** A solid world's first look (`createBlueprintPreview`): elevation on the 256 x 128 grid, plates and climate exactly as in the blueprint. */
export type SolidPreview = Common & {
  body: 'solid'
  preview: true
  seaLevel: number
  /** Elevation, 256 x 128, in the units of `seaLevel`: the generator's value at each texel centre, not an average. */
  height: BlueprintGrid
  plates: SolidBlueprint['plates']
  climate: SolidBlueprint['climate']
}
/** A coarse solid preview or a full gas or star blueprint. Solid previews omit drainage and weather. */
export type BlueprintPreview = SolidPreview | GasBlueprint | StarBlueprint

/* ------------------------------------------------------------- helpers --- */

const TAU = Math.PI * 2
const lonOf = (x: number, width: number) => ((x + 0.5) / width - 0.5) * TAU
const latOf = (y: number, height: number) => ((y + 0.5) / height - 0.5) * Math.PI
const direction = (lon: number, lat: number): Direction => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
const grid = (width: number, height: number, channels = 1): BlueprintGrid => ({
  width,
  height,
  channels,
  data: new Float32Array(width * height * channels),
})

class LineSet {
  points: number[] = []
  values: number[] = []
  starts: number[] = [0]
  tags: number[] = []
  add(lon: number, lat: number, value = 0) {
    this.points.push(lon, lat)
    this.values.push(value)
  }
  /** Close the current line; lines of fewer than two vertices are dropped. */
  end(tag = 0) {
    const first = this.starts[this.starts.length - 1]
    if (this.values.length - first < 2) {
      this.points.length = first * 2
      this.values.length = first
      return
    }
    this.starts.push(this.values.length)
    this.tags.push(tag)
  }
  build(): Polylines {
    return {
      points: Float32Array.from(this.points),
      values: Float32Array.from(this.values),
      starts: Uint32Array.from(this.starts),
      tags: Float32Array.from(this.tags),
    }
  }
}

/** Bilinear value of channel `channel` at a direction; longitude wraps, latitude clamps. */
export function sampleGrid(source: BlueprintGrid, at: Direction, channel = 0) {
  const { width, height, channels, data } = source
  const lon = Math.atan2(at[2], at[0]),
    lat = Math.asin(Math.max(-1, Math.min(1, at[1])))
  const fx = (lon / TAU + 0.5) * width - 0.5,
    fy = Math.max(0, Math.min(height - 1.0001, (lat / Math.PI + 0.5) * height - 0.5))
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy),
    tx = fx - x0,
    ty = fy - y0
  const v = (x: number, y: number) => data[(y * width + (((x % width) + width) % width)) * channels + channel]
  return (v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx) * (1 - ty) + (v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx) * ty
}

/** Temperature, moisture and biome weights at a direction, from a solid blueprint's climate grids. */
export function sampleClimate(blueprint: SolidBlueprint, at: Direction) {
  const { temperature, moisture, biomes } = blueprint.climate
  return {
    temperature: sampleGrid(temperature, at),
    moisture: sampleGrid(moisture, at),
    weights: Object.fromEntries(BIOMES.map((name, k) => [name, sampleGrid(biomes, at, k)])) as Record<BiomeName, number>,
  }
}

/**
 * Isolines of one channel of a grid at `level`, by marching squares with
 * longitude wrapping; each line carries `tag`. Lines shorter than `minPoints`
 * are dropped and vertices closer than a third of a texel are thinned.
 */
export function traceContours(source: BlueprintGrid, level: number, options: { tag?: number; minPoints?: number; channel?: number } = {}) {
  const lines = new LineSet()
  contour(source, level, lines, options.tag ?? 0, options.minPoints ?? 4, options.channel ?? 0)
  return lines.build()
}

function contour(source: BlueprintGrid, level: number, out: LineSet, tag: number, minPoints: number, channel = 0) {
  const { width: w, height: h, channels, data } = source
  const v = (x: number, y: number) => data[(y * w + (((x % w) + w) % w)) * channels + channel] - level
  const point = new Map<number, number>()
  const px: number[] = [],
    py: number[] = []
  const edge = (x: number, y: number, vertical: boolean) => {
    const key = (y * w + (((x % w) + w) % w)) * 2 + (vertical ? 1 : 0)
    let index = point.get(key)
    if (index === undefined) {
      const a = v(x, y),
        b = vertical ? v(x, y + 1) : v(x + 1, y)
      const t = a / (a - b)
      index = px.length
      px.push(lonOf(vertical ? x : x + t, w))
      py.push(latOf(vertical ? y + t : y, h))
      point.set(key, index)
    }
    return key
  }
  const segA: number[] = [],
    segB: number[] = []
  const seg = (p: number, q: number) => {
    segA.push(p)
    segB.push(q)
  }
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w; x++) {
      const a = v(x, y),
        b = v(x + 1, y),
        c = v(x + 1, y + 1),
        d = v(x, y + 1)
      const code = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0)
      if (code === 0 || code === 15) continue
      const top = () => edge(x, y, false),
        right = () => edge(x + 1, y, true),
        bottom = () => edge(x, y + 1, false),
        left = () => edge(x, y, true)
      switch (code) {
        case 1:
        case 14:
          seg(left(), top())
          break
        case 2:
        case 13:
          seg(top(), right())
          break
        case 3:
        case 12:
          seg(left(), right())
          break
        case 4:
        case 11:
          seg(right(), bottom())
          break
        case 6:
        case 9:
          seg(top(), bottom())
          break
        case 7:
        case 8:
          seg(left(), bottom())
          break
        default: {
          // Saddles: decide by the cell centre.
          const centre = (a + b + c + d) / 4 > 0
          if ((code === 5) === centre) {
            seg(left(), bottom())
            seg(top(), right())
          } else {
            seg(left(), top())
            seg(right(), bottom())
          }
        }
      }
    }
  const adjacency = new Map<number, number[]>()
  const link = (key: number, s: number) => {
    const list = adjacency.get(key)
    if (list) list.push(s)
    else adjacency.set(key, [s])
  }
  for (let s = 0; s < segA.length; s++) {
    link(segA[s], s)
    link(segB[s], s)
  }
  const used = new Uint8Array(segA.length)
  const walk = (start: number, from: number, chain: number[]) => {
    let key = from,
      s = start
    for (;;) {
      const next = adjacency.get(key)!.find(t => !used[t] && t !== s)
      if (next === undefined) return
      used[next] = 1
      key = segA[next] === key ? segB[next] : segA[next]
      chain.push(key)
      s = next
    }
  }
  const tolerance = (Math.PI / h) * 0.35
  for (let s = 0; s < segA.length; s++) {
    if (used[s]) continue
    used[s] = 1
    const forward = [segA[s], segB[s]]
    walk(s, segB[s], forward)
    const backward: number[] = []
    walk(s, segA[s], backward)
    const chain = backward.reverse().concat(forward)
    if (chain.length < minPoints) continue
    let lastLon = 1e9,
      lastLat = 1e9
    for (let i = 0; i < chain.length; i++) {
      const index = point.get(chain[i])!
      const lon = px[index],
        lat = py[index]
      let dl = Math.abs(lon - lastLon)
      if (dl > Math.PI) dl = TAU - dl
      if (i === 0 || i === chain.length - 1 || Math.hypot(dl * Math.cos(lat), lat - lastLat) > tolerance) {
        out.add(lon, lat)
        lastLon = lon
        lastLat = lat
      }
    }
    out.end(tag)
  }
}

/** Box-filter a single-channel grid down by an integer factor. */
function shrink(source: Float32Array, width: number, height: number, factor: number) {
  const w = width / factor,
    h = height / factor,
    out = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let j = 0; j < factor; j++) for (let i = 0; i < factor; i++) sum += source[(y * factor + j) * width + x * factor + i]
      out[y * w + x] = sum / (factor * factor)
    }
  return out
}

/** The same 1-4-1 smoothing, both ways, the drainage applies before it decides land: coastlines match its land/water. */
function shoreSmooth(field: Uint8Array, width: number, height: number) {
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + (((x % width) + width) % width)
  const tmp = new Float32Array(width * height),
    out = new Float32Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      tmp[y * width + x] = (field[at(x - 1, y) * 4] + 4 * field[(y * width + x) * 4] + field[at(x + 1, y) * 4]) / (6 * 255)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) out[y * width + x] = (tmp[at(x, y - 1)] + 4 * tmp[y * width + x] + tmp[at(x, y + 1)]) / 6
  return out
}

/** Area share of texels above `level`. */
function shareAbove(values: Float32Array, width: number, height: number, level: number) {
  let above = 0,
    total = 0
  for (let y = 0; y < height; y++) {
    const weight = Math.cos(latOf(y, height))
    for (let x = 0; x < width; x++) {
      total += weight
      if (values[y * width + x] > level) above += weight
    }
  }
  return above / total
}

/** Tangent east and north components of a vector at a direction. */
function tangent(at: Direction, v: Direction) {
  const lon = Math.atan2(at[2], at[0]),
    lat = Math.asin(Math.max(-1, Math.min(1, at[1])))
  const east = -Math.sin(lon) * v[0] + Math.cos(lon) * v[2]
  const north = -Math.sin(lat) * Math.cos(lon) * v[0] + Math.cos(lat) * v[1] - Math.sin(lat) * Math.sin(lon) * v[2]
  return [east, north] as const
}
const cross = (a: Direction, b: Direction): Direction => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

function windGrid(field: (at: Direction) => Direction) {
  const wind = grid(128, 64, 2)
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 128; x++) {
      const at = direction(lonOf(x, 128), latOf(y, 64))
      const [east, north] = tangent(at, field(at))
      wind.data[(y * 128 + x) * 2] = east
      wind.data[(y * 128 + x) * 2 + 1] = north
    }
  return wind
}

/* --------------------------------------------------------------- solid --- */

let lattice: Uint8Array | undefined
/** The shader's cosmetic lattice noise, trilinear with the quintic fade, as the weather's R8 texture reads it. */
function latticeNoise(p: Direction) {
  lattice ??= scalarPixels()
  const n = DETAIL_NOISE_SIZE,
    mask = n - 1
  const ix = Math.floor(p[0]),
    iy = Math.floor(p[1]),
    iz = Math.floor(p[2])
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const fx = fade(p[0] - ix),
    fy = fade(p[1] - iy),
    fz = fade(p[2] - iz)
  const at = (x: number, y: number, z: number) => lattice![(x & mask) + (y & mask) * n + (z & mask) * n * n] / 255
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t
  const plane = (z: number) => lerp(lerp(at(ix, iy, z), at(ix + 1, iy, z), fx), lerp(at(ix, iy + 1, z), at(ix + 1, iy + 1, z), fx), fy)
  return lerp(plane(iz), plane(iz + 1), fz)
}

/** The weather simulation's whole wind (weatherSim.ts velocityFragment, storms included) on the CPU, at clock time 0. */
function solidWind(seed: number, storms: ReturnType<typeof weatherStorms>, cloudSeed: readonly [number, number, number]) {
  const stream = (w: Direction) =>
    latticeNoise([w[0] * 1.8 + cloudSeed[0] * 0.37, w[1] * 1.8 + cloudSeed[1] * 0.37, w[2] * 1.8 + cloudSeed[2] * 0.37]) +
    0.4 *
      latticeNoise([w[0] * 3.7 - cloudSeed[0] * 0.21 + 9.1, w[1] * 3.7 - cloudSeed[1] * 0.21 + 9.1, w[2] * 3.7 - cloudSeed[2] * 0.21 + 9.1])
  const sq = (x: number) => x * x
  return (w: Direction): Direction => {
    const x = Math.abs(w[1])
    const jets = -0.22 * Math.exp(-sq(x / 0.28)) + 0.3 * Math.exp(-sq((x - 0.62) / 0.16)) - 0.12 * Math.exp(-sq((x - 0.93) / 0.07))
    const zonal = cross([0, 1, 0], w)
    const h = 0.02
    const g: Direction = [
      (stream([w[0] + h, w[1], w[2]]) - stream([w[0] - h, w[1], w[2]])) / (2 * h),
      (stream([w[0], w[1] + h, w[2]]) - stream([w[0], w[1] - h, w[2]])) / (2 * h),
      (stream([w[0], w[1], w[2] + h]) - stream([w[0], w[1], w[2] - h])) / (2 * h),
    ]
    const curl = cross(w, g)
    const v: [number, number, number] = [zonal[0] * jets + curl[0] * 0.1, zonal[1] * jets + curl[1] * 0.1, zonal[2] * jets + curl[2] * 0.1]
    storms.centres.forEach((s, i) => {
      const radius = Math.abs(s[3])
      if (radius <= 0) return
      const d2 = (2 * Math.max(0, 1 - (w[0] * s[0] + w[1] * s[1] + w[2] * s[2]))) / (radius * radius)
      const spin = Math.sign(s[3]) * storms.strength[i] * (4 * Math.exp(-d2 * 1.2) + 0.8 * Math.exp(-d2 * 0.25))
      const k = cross([s[0], s[1], s[2]], w)
      v[0] += spin * k[0]
      v[1] += spin * k[1]
      v[2] += spin * k[2]
    })
    // The velocity texture stores each component within +-1.5.
    return [Math.max(-1.5, Math.min(1.5, v[0])), Math.max(-1.5, Math.min(1.5, v[1])), Math.max(-1.5, Math.min(1.5, v[2]))]
  }
}

type SolidLayers = Pick<SolidBlueprint, 'plates' | 'climate'> & { elevation: BlueprintGrid }
/**
 * Plates and climate on one placement of a 256 x 128 grid, and the elevation
 * the generator gives at those points (a coarse first look at the terrain).
 */
function platesAndClimate(plan: TerrainPlan, sea: number, lap: (name: string) => void): SolidLayers {
  // Plates and climate share one placement of a 256 x 128 grid: ownership, outlines and edge kinds,
  // then temperature, moisture and biomes from the generator's own surface evaluation.
  const plates = plan.plates,
    P = plates.count
  const CW = 256,
    CH = 128
  const owner = new Uint8Array(CW * CH),
    convergence = new Float32Array(CW * CH),
    signed = new Float32Array(CW * CH * P)
  const temperature = grid(CW, CH),
    moisture = grid(CW, CH),
    biomes = grid(CW, CH, BIOMES.length),
    elevation = grid(CW, CH),
    seaIce = grid(CW, CH)
  const batch = new Batch(CW),
    warped = new Float64Array(3)
  for (let y = 0; y < CH; y++) {
    const row: Direction[] = []
    for (let x = 0; x < CW; x++) row.push(direction(lonOf(x, CW), latOf(y, CH)))
    placePoints(plan, batch, row)
    for (let x = 0; x < CW; x++) {
      const i = y * CW + x
      const own = plateOwner(plates, row[x][0], row[x][1], row[x][2], batch.coarse, x, warped)
      const [qx, qy, qz] = warped
      const c = plates.centre
      // Signed distance to each plate's cell along the bisector planes (plateFeatures' measure): positive inside.
      let nearest = Infinity,
        neighbour = own
      for (let p = 0; p < P; p++) {
        if (p === own) continue
        const d =
          (qx * (c[own * 3] - c[p * 3]) + qy * (c[own * 3 + 1] - c[p * 3 + 1]) + qz * (c[own * 3 + 2] - c[p * 3 + 2])) *
          plates.inverseSeparation[own * P + p]
        signed[i * P + p] = -d
        if (d < nearest) {
          nearest = d
          neighbour = p
        }
      }
      signed[i * P + own] = nearest
      owner[i] = own
      // Closing speed against the nearest neighbour, as plateFeatures measures it.
      const s = plates.spin
      const sx = s[own * 3] - s[neighbour * 3],
        sy = s[own * 3 + 1] - s[neighbour * 3 + 1],
        sz = s[own * 3 + 2] - s[neighbour * 3 + 2]
      const vx = sy * qz - sz * qy,
        vy = sz * qx - sx * qz,
        vz = sx * qy - sy * qx
      let tx = c[neighbour * 3] - c[own * 3],
        ty = c[neighbour * 3 + 1] - c[own * 3 + 1],
        tz = c[neighbour * 3 + 2] - c[own * 3 + 2]
      const along = tx * qx + ty * qy + tz * qz
      tx -= qx * along
      ty -= qy * along
      tz -= qz * along
      const tl = 1 / Math.max(1e-9, Math.hypot(tx, ty, tz))
      convergence[i] = Math.max(-1, Math.min(1, ((vx * tx + vy * ty + vz * tz) * tl) / 0.9))
    }
    surface(plan, batch, CW)
    for (let x = 0; x < CW; x++) {
      const i = y * CW + x,
        e = batch.elevation[x],
        t = batch.temperature[x]
      elevation.data[i] = e
      temperature.data[i] = t
      moisture.data[i] = batch.moisture[x]
      if (e <= sea) {
        seaIce.data[i] = iceCover(t) > 0.5 ? 1 : 0
        continue
      }
      const weights = biomeWeights(t, batch.moisture[x], Math.max(0, (e - sea) / (1 - sea)), batch.ridge[x])
      BIOMES.forEach((name, k) => (biomes.data[i * BIOMES.length + k] = weights[name]))
    }
  }
  lap('climate')
  const outlines = new LineSet()
  const edgeLength: Record<BoundaryKind, number> = { convergent: 0, divergent: 0, transform: 0 }
  const convergenceGrid: BlueprintGrid = { width: CW, height: CH, channels: 1, data: convergence }
  for (let p = 0; p < P; p++) {
    const one = new LineSet()
    contour({ width: CW, height: CH, channels: P, data: signed }, 0, one, p, 6, p)
    const built = one.build()
    for (let line = 0; line < built.starts.length - 1; line++) {
      let previous: Direction | undefined
      for (let k = built.starts[line]; k < built.starts[line + 1]; k++) {
        const lon = built.points[k * 2],
          lat = built.points[k * 2 + 1],
          at = direction(lon, lat)
        // Just inside this plate, the closing speed against its neighbour.
        const inside = sampleGridNearest(convergenceGrid, at, owner, p)
        outlines.add(lon, lat, inside)
        if (previous) {
          const length = Math.acos(Math.max(-1, Math.min(1, previous[0] * at[0] + previous[1] * at[1] + previous[2] * at[2])))
          edgeLength[boundaryKind(inside)] += length
        }
        previous = at
      }
      outlines.end(p)
    }
  }
  const totalEdge = edgeLength.convergent + edgeLength.divergent + edgeLength.transform || 1
  lap('plates')
  return {
    elevation,
    plates: {
      count: P,
      centre: Float32Array.from(plates.centre),
      spin: Float32Array.from(plates.spin),
      continental: Uint8Array.from(plates.continental),
      owner,
      outlines: outlines.build(),
      edges: {
        convergent: edgeLength.convergent / totalEdge,
        divergent: edgeLength.divergent / totalEdge,
        transform: edgeLength.transform / totalEdge,
      },
    },
    climate: { temperature, moisture, biomes, seaIce },
  }
}

function solidBlueprint(common: Common, body: PlanetDefinition, storminess: number, change: number): SolidBlueprint {
  const timings = common.timings
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - mark)
    mark = now
  }
  const sea = body.terrain.sea
  const plan = terrainPlan(body)
  const field = generateSurfaceField(body)
  const FW = field.width,
    FH = field.height
  lap('field')
  const drainage = buildDrainage(field.pixels as Uint8Array, field.biomes!, FW, FH, sea, body.terrain.seed)
  lap('drainage')

  // Elevation at half resolution; the coastline at full resolution, smoothed as the drainage decides land.
  const raw = new Float32Array(FW * FH)
  for (let i = 0; i < raw.length; i++) raw[i] = field.pixels[i * 4] / 255
  const W = FW / 2,
    H = FH / 2
  const height: BlueprintGrid = { width: W, height: H, channels: 1, data: shrink(raw, FW, FH, 2) }
  const shore = shoreSmooth(field.pixels as Uint8Array, FW, FH)
  const coastline = traceContours({ width: FW, height: FH, channels: 1, data: shore }, sea, { minPoints: 6 })
  const landShare = shareAbove(shore, FW, FH, sea)
  lap('terrain')

  const layers = platesAndClimate(plan, sea, lap)

  // Drainage as vectors: follow each river from its source down the packed flow codes.
  const R = drainage.rivers
  const DX = [1, 1, 0, -1, -1, -1, 0, 1],
    DY = [0, 1, 1, 1, 0, -1, -1, -1]
  const MIN_STRENGTH = 0.08
  const isRiver = (i: number) => (R[i * 4] & 16) !== 0 && R[i * 4 + 1] / 255 >= MIN_STRENGTH
  const downstream = (i: number) => {
    const code = R[i * 4] & 15
    if (!code) return -1
    const x = i % FW,
      y = (i - x) / FW,
      ny = y + DY[code - 1]
    return ny < 0 || ny >= FH ? -1 : ny * FW + ((x + DX[code - 1] + FW) % FW)
  }
  const fed = new Uint8Array(FW * FH)
  for (let i = 0; i < FW * FH; i++)
    if (isRiver(i)) {
      const j = downstream(i)
      if (j >= 0) fed[j] = 1
    }
  const rivers = new LineSet(),
    visited = new Uint8Array(FW * FH)
  for (let i = 0; i < FW * FH; i++) {
    if (!isRiver(i) || fed[i]) continue
    for (let j = i; ;) {
      const x = j % FW,
        y = (j - x) / FW
      // Centreline offset within the cell, as the shader draws it.
      const ox = ((R[j * 4 + 2] - 127.5) / 127.5) * 0.32,
        oy = ((R[j * 4 + 3] - 127.5) / 127.5) * 0.32
      rivers.add(lonOf(x + ox, FW), latOf(y + oy, FH), R[j * 4 + 1] / 255)
      // A river joining one already traced ends at the junction.
      if (visited[j]) break
      visited[j] = 1
      const next = downstream(j)
      if (next < 0 || !(R[next * 4] & 16)) break
      j = next
    }
    rivers.end()
  }
  const lakeDepth = new Float32Array(FW * FH)
  for (let i = 0; i < lakeDepth.length; i++) lakeDepth[i] = drainage.water[i * 4] / 255
  const lakes = traceContours({ width: FW, height: FH, channels: 1, data: lakeDepth }, 0.02, { minPoints: 4 })
  lap('rivers')

  const weather = solidWeather(body, storminess, change)
  lap('weather')

  return {
    ...common,
    body: 'solid',
    seaLevel: sea,
    landShare,
    height,
    coastline,
    plates: layers.plates,
    climate: layers.climate,
    drainage: { rivers: rivers.build(), lakes },
    weather,
  }
}

/** A solid blueprint's weather at clock time 0: the storms, and the wind they and the jets make. */
function solidWeather(body: PlanetDefinition, storminess: number, change: number): SolidBlueprint['weather'] {
  const storms = weatherStorms(body.clouds.seed, body.clouds.coverage, storminess, 0, [0, 0], change)
  const wind = windGrid(solidWind(body.clouds.seed, storms, cloudSeedOffset(body.clouds.seed)))
  const stormList: BlueprintStorm[] = []
  storms.centres.forEach((s, i) => {
    if (s[3] === 0 || storms.strength[i] === 0) return
    stormList.push({
      centre: [s[0], s[1], s[2]],
      radius: Math.abs(s[3]),
      turn: s[3] > 0 ? 1 : -1,
      strength: storms.strength[i],
      kind: i < CYCLONE_SLOTS ? 'cyclone' : 'low',
    })
  })
  return { cloudCover: body.clouds.coverage, storminess, storms: stormList, wind }
}

/** Nearest texel to `at` owned by `plate` among the four around it (an outline vertex sits between owners). */
function sampleGridNearest(source: BlueprintGrid, at: Direction, owner: Uint8Array, plate: number) {
  const { width, height, data } = source
  const lon = Math.atan2(at[2], at[0]),
    lat = Math.asin(Math.max(-1, Math.min(1, at[1])))
  const fx = (lon / TAU + 0.5) * width - 0.5,
    fy = Math.max(0, Math.min(height - 1, (lat / Math.PI + 0.5) * height - 0.5))
  let best = 0,
    bestDistance = Infinity
  for (let j = 0; j <= 1; j++)
    for (let i = 0; i <= 1; i++) {
      const x = Math.floor(fx) + i,
        y = Math.min(height - 1, Math.floor(fy) + j)
      const k = y * width + (((x % width) + width) % width)
      const distance = Math.hypot(x - fx, y - fy)
      if (owner[k] === plate && distance < bestDistance) {
        bestDistance = distance
        best = data[k]
      }
    }
  return best
}

/* ----------------------------------------------------------------- gas --- */

/** gasSim.ts jetSpeed: zonal angular speed at height y (sine of latitude). */
const JET_STRENGTH = 1.2
const jetSpeed = (y: number, bands: number) => {
  const phase = y * bands * Math.PI
  return (JET_STRENGTH * (0.3 * Math.cos(phase) + 0.17 * 0.47 * Math.cos(phase * 0.47 + 1.8))) / 0.38
}

function gasBlueprint(common: Common, body: GasGiantDefinition): GasBlueprint {
  const started = performance.now()
  const sample = createGasSampler(body)
  const brightness = grid(512, 256)
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 512; x++) {
      const c = sample(direction(lonOf(x, 512), latOf(y, 256)))
      brightness.data[y * 512 + x] = Math.sqrt(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
    }
  common.timings.bands = Math.round(performance.now() - started)
  // Jets: runs of one sign of the zonal speed, from pole to pole.
  const jets: GasBlueprint['jets'] = []
  const steps = 2048
  let start = -1,
    sign = Math.sign(jetSpeed(-1, body.bands)) || 1,
    peak = 0
  for (let k = 1; k <= steps; k++) {
    const y = -1 + (2 * k) / steps
    const speed = jetSpeed(y, body.bands)
    const s = Math.sign(speed) || sign
    if (s !== sign || k === steps) {
      jets.push({ south: Math.asin(start), north: Math.asin(y), direction: sign as 1 | -1, speed: peak })
      start = y
      sign = s
      peak = 0
    }
    peak = Math.max(peak, Math.abs(speed))
  }
  const storms: BlueprintStorm[] = body.storms.map(s => ({
    centre: direction(s.longitude, s.latitude),
    radius: Math.hypot(s.width, s.height) / Math.SQRT2,
    turn: s.twist >= 0 ? 1 : -1,
    strength: Math.abs(s.twist),
    kind: 'oval',
    size: { east: s.width, north: s.height },
  }))
  // Jets and the saved storms as shielded vortices (gasSim.ts windFragment), without its curl-noise eddies.
  const wind = windGrid(at => {
    let v: Direction = cross([0, 1, 0], at).map(c => c * jetSpeed(at[1], body.bands)) as unknown as Direction
    let shield = 1
    const swirl: [number, number, number] = [0, 0, 0]
    for (const s of body.storms) {
      const n = direction(s.longitude, s.latitude)
      const facing = Math.min(1, Math.max(0, (at[0] * n[0] + at[1] * n[1] + at[2] * n[2] - 0.15) / 0.3))
      if (facing <= 0) continue
      const t: Direction = [-Math.sin(s.longitude), 0, Math.cos(s.longitude)]
      const b = cross(n, t)
      const u = (at[0] * t[0] + at[1] * t[1] + at[2] * t[2]) / s.width,
        w = (at[0] * b[0] + at[1] * b[1] + at[2] * b[2]) / s.height,
        r2 = u * u + w * w
      shield *= 1 - Math.exp(-r2 * 0.45) * facing * 0.97
      const k = cross(n, at),
        spin = Math.sign(s.twist) * Math.exp(-r2) * facing * 3
      swirl[0] += k[0] * spin
      swirl[1] += k[1] * spin
      swirl[2] += k[2] * spin
    }
    v = [v[0] * shield + swirl[0], v[1] * shield + swirl[1], v[2] * shield + swirl[2]]
    return v
  })
  common.timings.flow = Math.round(performance.now() - started - common.timings.bands)
  return { ...common, body: 'gas', bands: body.bands, turbulence: body.turbulence, contrast: body.contrast, brightness, jets, storms, wind }
}

/* --------------------------------------------------------------- entry --- */

/** The parts every blueprint shares: placement, sun, air and companions. Cheap. */
function commonOf(resolved: ReturnType<typeof resolveWorld>): Common {
  const body = resolved.body
  const ringRandom = seededRandom((resolved.world.seed ^ PLANET_RING_SALT) >>> 0)
  const rings: BlueprintRing[] = resolved.rings.length
    ? ringLayout(resolved.rings, ringRandom).map(({ band, gaps }) => ({
        ...band,
        gaps: gaps.map(g => ({ centre: g.center, width: g.width, depth: g.depth })),
      }))
    : []
  const moonRandom = seededRandom((resolved.world.seed ^ PLANET_MOON_SALT) >>> 0)
  const ringOuter = rings.length ? Math.max(...rings.map(r => r.outer)) : undefined
  let innerReach = 0
  const moons: BlueprintMoon[] = Array.from({ length: resolved.moons }, (_, index) => {
    const layout = moonLayout({
      planetRadius: 1,
      random: moonRandom,
      index,
      ringOuter,
      size: resolved.moonSize,
      distance: resolved.moonDistance,
      innerReach,
    })
    innerReach = layout.orbitRadius + layout.radius
    return { radius: layout.radius, orbit: layout.orbitRadius, phase: layout.phase, speed: layout.speed }
  })
  return {
    format: BLUEPRINT_FORMAT,
    version: BLUEPRINT_VERSION,
    world: resolved.world,
    seed: resolved.world.seed,
    radius: body.radius,
    axis: { tilt: resolved.axisTilt, longitude: resolved.axisLongitude, spinPhase: resolved.spinPhase, spinRate: resolved.spinRate },
    sun: [...resolved.sunDirection],
    air: { scaleHeight: airOptics(resolved.style.air).height, density: resolved.style.air.density },
    moons,
    rings,
    timings: {},
  }
}

function starBlueprint(common: Common, body: StarBody, started: number): StarBlueprint {
  common.timings.total = Math.round(performance.now() - started)
  return { ...common, body: 'star', color: body.color, intensity: body.intensity, corona: body.corona, rays: body.rays }
}

/** True when two resolved solid worlds share everything but their weather: cloud cover, storminess and changing weather. */
function sameGround(a: ReturnType<typeof resolveWorld>, b: ReturnType<typeof resolveWorld>) {
  if (!('terrain' in a.body) || !('terrain' in b.body)) return false
  const ground = (body: PlanetDefinition) => JSON.stringify({ ...body, clouds: { ...body.clouds, coverage: 0 } })
  return ground(a.body) === ground(b.body)
}

/** True when two resolved worlds build the same surface, weather and bands; only placement, sun, air or companions differ. */
function sameSurface(a: ReturnType<typeof resolveWorld>, b: ReturnType<typeof resolveWorld>) {
  return (
    JSON.stringify(a.body) === JSON.stringify(b.body) &&
    a.style.look.storminess === b.style.look.storminess &&
    a.style.look.weatherChange === b.style.look.weatherChange
  )
}

/**
 * The layers of a world as plain data, computed with the renderer's own
 * resolver, generator and seeded streams. Deterministic: one description
 * always gives the same blueprint.
 *
 * `reuse` is a blueprint of a world with the same surface (for example one
 * that differs only in moons, rings, axis tilt, sun, air or weather): its
 * surface layers are taken over instead of recomputed, so the call takes
 * milliseconds. The result then shares those typed arrays with `reuse`.
 * Any other `reuse` is ignored.
 */
export function createBlueprint(input: WorldDescription, options: { reuse?: Blueprint } = {}): Blueprint {
  const started = performance.now()
  const resolved = resolveWorld(input)
  const body = resolved.body
  const common = commonOf(resolved)
  if (isStarBody(body)) return starBlueprint(common, body, started)
  const reuse = options.reuse
  if (reuse && sameSurface(resolveWorld(reuse.world), resolved)) {
    const blueprint = { ...reuse, ...common } as Blueprint
    blueprint.timings.total = Math.round(performance.now() - started)
    return blueprint
  }
  // Only the weather differs: keep the surface and draw the storms and wind again.
  if (reuse?.body === 'solid' && !isGasBody(body) && sameGround(resolveWorld(reuse.world), resolved)) {
    const look = resolved.style.look
    const blueprint = { ...reuse, ...common, weather: solidWeather(body, look.storminess, look.weatherChange) } as Blueprint
    blueprint.timings.total = Math.round(performance.now() - started)
    return blueprint
  }
  const blueprint = isGasBody(body)
    ? gasBlueprint(common, body)
    : solidBlueprint(common, body, resolved.style.look.storminess, resolved.style.look.weatherChange)
  blueprint.timings.total = Math.round(performance.now() - started)
  return blueprint
}

/**
 * A first look at a solid world in about a third of the time of
 * `createBlueprint`: plates and climate exactly as the blueprint has them,
 * the elevation only on their 256 x 128 grid (`height`), and no coastline,
 * drainage or weather. Gas worlds and stars are quick to build whole, so their preview
 * is the full blueprint.
 */
export function createBlueprintPreview(input: WorldDescription): BlueprintPreview {
  const started = performance.now()
  const resolved = resolveWorld(input)
  const body = resolved.body
  const common = commonOf(resolved)
  if (isStarBody(body)) return starBlueprint(common, body, started)
  if (isGasBody(body)) {
    const gas = gasBlueprint(common, body)
    gas.timings.total = Math.round(performance.now() - started)
    return gas
  }
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    common.timings[name] = Math.round(now - mark)
    mark = now
  }
  const plan = terrainPlan(body)
  lap('plan')
  const layers = platesAndClimate(plan, body.terrain.sea, lap)
  common.timings.total = Math.round(performance.now() - started)
  return {
    ...common,
    body: 'solid',
    preview: true,
    seaLevel: body.terrain.sea,
    height: layers.elevation,
    plates: layers.plates,
    climate: layers.climate,
  }
}

/** Every typed array in a blueprint, to transfer it from a worker without copying. */
export function blueprintBuffers(blueprint: Blueprint): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>()
  const visit = (value: unknown) => {
    if (ArrayBuffer.isView(value)) buffers.add(value.buffer as ArrayBuffer)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(blueprint)
  return [...buffers]
}
