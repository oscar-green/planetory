import { parsePlanetDefinition, type PlanetDefinition } from './definition.js'
import { clamp, hash, longitudeTable, noiseRow, smooth } from './noise.js'
import type { Direction } from './topology.js'

/*
 * The `tectonic-v1` solid-world generator: plates decide where continents,
 * mountain belts, trenches, island arcs, ridges and rifts go; fractal coastal
 * detail, ridged crests and valleys, hills and a hypsometric curve shape the
 * height; prevailing winds carry moisture and leave rain shadows.
 *
 * Generation has two steps. `terrainPlan` measures a world once on a coarse
 * 256 x 128 grid: plates, smooth inputs, the coast height that gives the
 * world's land share, the hypsometric curve and the wind-carried moisture.
 * `surface` then turns any list of directions into surface samples using only
 * that plan. Field rows, helper-worker bands and point queries (survey
 * summaries, previews) all run the same code, so they agree.
 *
 * Ideas, implemented from their descriptions (no code copied):
 * - plates as a warped spherical Voronoi partition with Euler-pole drift, the
 *   relative motion across each boundary deciding the landform (Cortial et al.
 *   2019, "Procedural Tectonic Planets"; Red Blob Games, "Procedural map
 *   generation on a sphere");
 * - Musgrave's ridged multifractal for crests;
 * - a bimodal hypsometric curve (land plateau, shelf, shelf break, abyss);
 * - Hadley/Ferrel/polar wind bands and orographic rain shadows.
 */

/** Canonical solid field row count; independent of renderer quality. */
export const FIELD_HEIGHT = 512
/** Canonical solid field column count; independent of renderer quality. */
export const FIELD_WIDTH = FIELD_HEIGHT * 2
const BLOCK = 4,
  GRID_WIDTH = FIELD_WIDTH / BLOCK,
  GRID_HEIGHT = FIELD_HEIGHT / BLOCK

/** Smooth inputs, sampled once per 4 x 4 texel block and interpolated. */
const Coarse = {
  WarpX: 0,
  WarpY: 1,
  WarpZ: 2,
  CoastWarp: 3,
  BeltStrength: 4,
  OldMask: 5,
  Temperature: 6,
  Moisture: 7,
  CloudWarp: 8,
  Province: 9,
  /** The first two continent octaves, the first cloud octaves, the first hill octave and the crest phase. */
  ContinentLow: 10,
  CloudLow: 11,
  HillsLow: 12,
  CrestPhase: 13,
  Count: 14,
} as const
/** Plate features per node of a 512 x 256 grid (one node per 2 x 2 texels), interpolated per texel. */
const Plate = { Bias: 0, Mountain: 1, Arc: 2, Seafloor: 3, Rift: 4, Edge: 5, Count: 6 } as const
const PLATE_WIDTH = FIELD_WIDTH / 2,
  PLATE_HEIGHT = FIELD_HEIGHT / 2

/** Seeded plate centres, spin vectors, crust classification and pairwise geometry. */
export type Plates = Readonly<{
  count: number
  /** xyz per plate. */
  centre: Float64Array
  /** Euler pole times angular speed, xyz per plate. */
  spin: Float64Array
  continental: Uint8Array
  /** Relief bias from crust type. */
  crust: Float64Array
  /** Decides which of two oceanic plates sinks. */
  buoyancy: Float64Array
  /** count x count, 1 / |a - b|. */
  inverseSeparation: Float64Array
}>

/** Everything a world needs before any texel is evaluated. Plain data: helper workers receive a copy. */
export type TerrainPlan = Readonly<{
  definition: PlanetDefinition
  island: boolean
  /** Target share of the surface above sea level. */
  land: number
  plates: Plates
  coarse: Float32Array
  /** Normalised wind-carried moisture per coarse cell. */
  wind: Float32Array
  /** Relief of the base coast, around which coastal detail is strongest. */
  shore: number
  /** Relief at sea level, and relief spans of land (to the highest crests) and sea (to the abyss). */
  coast: number
  peak: number
  abyss: number
}>

/** Land share from the saved sea level and contrast: higher sea, less land; higher contrast, steeper relief. */
export function targetLandShare(definition: PlanetDefinition): number {
  const x = (0.51 - definition.terrain.sea) / (0.115 * definition.terrain.contrast)
  // Normal cumulative distribution (Abramowitz-Stegun 7.1.26 erf).
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2)
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return Math.min(0.92, Math.max(0.12, 0.5 * (1 + Math.sign(x) * erf)))
}

const random = (seed: number, index: number, salt: number) => hash(index, salt, 0x5bd1e995, seed)
function unitVector(seed: number, index: number, salt: number): [number, number, number] {
  const z = random(seed, index, salt) * 2 - 1,
    angle = random(seed, index, salt + 1) * Math.PI * 2,
    r = Math.sqrt(1 - z * z)
  return [r * Math.cos(angle), z, r * Math.sin(angle)]
}
const isIsland = (definition: PlanetDefinition) => definition.terrain.scale > 4.2

const plateSeed = (definition: PlanetDefinition) => definition.terrain.seed ^ 0x2c1b3c6d
/**
 * How many plates a world has: its explicit count, or 11 to 17 from the seed
 * (18 to 24 on island worlds). Plates are placed in the same seeded order
 * whatever the count, so a smaller count keeps the first plates of a larger one.
 */
export function plateCount(definition: PlanetDefinition): number {
  if (definition.terrain.plates !== undefined) return definition.terrain.plates
  return (isIsland(definition) ? 18 : 11) + Math.floor(random(plateSeed(definition), 0, 1) * 7)
}

function createPlates(definition: PlanetDefinition, land: number): Plates {
  const seed = plateSeed(definition)
  const island = isIsland(definition)
  const count = plateCount(definition)
  const centre = new Float64Array(count * 3),
    spin = new Float64Array(count * 3),
    continental = new Uint8Array(count),
    buoyancy = new Float64Array(count)
  // Rejection keeps plates from stacking into slivers while staying irregular.
  for (let i = 0, attempt = 0; i < count; attempt++) {
    const v = unitVector(seed, attempt, 11)
    let ok = true
    if (attempt <= 400)
      for (let j = 0; j < i; j++)
        if (v[0] * centre[j * 3] + v[1] * centre[j * 3 + 1] + v[2] * centre[j * 3 + 2] > Math.cos(0.42)) ok = false
    if (!ok) continue
    centre.set(v, i * 3)
    const pole = unitVector(seed, i, 23),
      speed = 0.35 + random(seed, i, 29) * 0.65
    spin.set([pole[0] * speed, pole[1] * speed, pole[2] * speed], i * 3)
    buoyancy[i] = random(seed, i, 31)
    i++
  }
  // Continental plates in a seeded order until they cover a little more than
  // the target land; noise later floods their margins.
  const target = land * (island ? 0.5 : 1.05)
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => random(seed, a, 41) - random(seed, b, 41))
  const area = new Float64Array(count)
  for (let y = 0; y < 32; y++) {
    const latitude = ((y + 0.5) / 32 - 0.5) * Math.PI,
      cy = Math.cos(latitude)
    for (let x = 0; x < 64; x++) {
      const longitude = ((x + 0.5) / 64) * Math.PI * 2,
        n = [cy * Math.cos(longitude), Math.sin(latitude), cy * Math.sin(longitude)]
      let best = 0,
        bestDot = -2
      for (let p = 0; p < count; p++) {
        const d = n[0] * centre[p * 3] + n[1] * centre[p * 3 + 1] + n[2] * centre[p * 3 + 2]
        if (d > bestDot) {
          bestDot = d
          best = p
        }
      }
      area[best] += cy
    }
  }
  const total = area.reduce((a, b) => a + b, 0)
  let covered = 0
  for (const p of order) {
    if (covered >= target) break
    continental[p] = 1
    covered += area[p] / total
  }
  const inverseSeparation = new Float64Array(count * count)
  for (let a = 0; a < count; a++)
    for (let b = 0; b < count; b++) {
      const dx = centre[a * 3] - centre[b * 3],
        dy = centre[a * 3 + 1] - centre[b * 3 + 1],
        dz = centre[a * 3 + 2] - centre[b * 3 + 2]
      inverseSeparation[a * count + b] = a === b ? 0 : 1 / Math.hypot(dx, dy, dz)
    }
  // Island worlds: crust type matters less, so land breaks into archipelagos.
  const crust = Float64Array.from(continental, c => (c ? 0.2 : -0.26) * (island ? 0.25 : 1))
  return { count, centre, spin, continental, crust, buoyancy, inverseSeparation }
}

/** Working arrays for evaluating up to `capacity` directions at once. */
export class Batch {
  readonly capacity: number
  readonly X: Float64Array
  readonly Y: Float64Array
  readonly Z: Float64Array
  /** Inputs: smooth channels (stride Coarse.Count) and plate features (stride Plate.Count). */
  readonly coarse: Float64Array
  readonly plate: Float64Array
  readonly windMoisture: Float64Array
  /** Outputs: relief before hypsometry, elevation, moisture, temperature, ridge and cloud. */
  readonly relief: Float64Array
  readonly elevation: Float64Array
  readonly moisture: Float64Array
  readonly temperature: Float64Array
  readonly ridge: Float64Array
  readonly cloud: Float64Array
  readonly detail: Float64Array
  // Scratch.
  readonly CX: Float64Array
  readonly CY: Float64Array
  readonly CZ: Float64Array
  readonly a: Float64Array
  readonly b: Float64Array
  readonly c: Float64Array
  readonly d: Float64Array
  readonly e: Float64Array
  /** Compact work list shared by the separate belt, old range and shore passes. */
  readonly subset: { index: Int32Array; X: Float64Array; Y: Float64Array; Z: Float64Array; values: Float64Array; crest: Float64Array }
  constructor(capacity: number) {
    this.capacity = capacity
    const array = () => new Float64Array(capacity)
    this.X = array()
    this.Y = array()
    this.Z = array()
    this.coarse = new Float64Array(capacity * Coarse.Count)
    this.plate = new Float64Array(capacity * Plate.Count)
    this.windMoisture = array()
    this.relief = array()
    this.elevation = array()
    this.moisture = array()
    this.temperature = array()
    this.ridge = array()
    this.cloud = array()
    this.detail = array()
    this.CX = array()
    this.CY = array()
    this.CZ = array()
    this.a = array()
    this.b = array()
    this.c = array()
    this.d = array()
    this.e = array()
    this.subset = { index: new Int32Array(capacity), X: array(), Y: array(), Z: array(), values: array(), crest: array() }
  }
}

/** Bilinear lookup of a grid at fractional node coordinates, wrapping in longitude. */
function gridLookup(
  grid: Float32Array | Float64Array,
  width: number,
  height: number,
  channels: number,
  gx: number,
  gy: number,
  out: Float64Array,
  offset: number,
  order: 'xy' | 'yx' = 'xy',
) {
  const y = Math.min(height - 1, Math.max(0, gy))
  const i0 = Math.floor(gx),
    j0 = Math.min(height - 2, Math.floor(y)),
    fx = gx - i0,
    fy = Math.min(1, y - j0)
  const left = ((i0 % width) + width) % width,
    right = (left + 1) % width
  const a = (j0 * width + left) * channels,
    b = (j0 * width + right) * channels,
    c = ((j0 + 1) * width + left) * channels,
    d = ((j0 + 1) * width + right) * channels
  // Plate nodes interpolate across first. Arbitrary points must match
  // gridRow then rowLookup exactly, including floating-point rounding.
  if (order === 'yx') {
    for (let k = 0; k < channels; k++) {
      const l = grid[a + k] + (grid[c + k] - grid[a + k]) * fy,
        r = grid[b + k] + (grid[d + k] - grid[b + k]) * fy
      out[offset + k] = l + (r - l) * fx
    }
    return
  }
  for (let k = 0; k < channels; k++) {
    const top = grid[a + k] + (grid[b + k] - grid[a + k]) * fx,
      bottom = grid[c + k] + (grid[d + k] - grid[c + k]) * fx
    out[offset + k] = top + (bottom - top) * fy
  }
}
/** Node coordinates on a grid of `cells` texels per node, from texel coordinates (texel centres are integers). */
const node = (texel: number, cells: number) => (texel + 0.5) / cells - 0.5

const bump = (x: number, centre: number, width: number) => {
  const t = (x - centre) / width
  return Math.exp(-t * t)
}

/**
 * Add octaves [first, end) of lattice noise to `out`, scaled by `gain`:
 * amplitude 0.5 * persistence^o at scale * 2.03^o with seed + o * step.
 */
function octaves(
  batch: Batch,
  out: Float64Array,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  count: number,
  scale: number,
  seed: number,
  first: number,
  end: number,
  persistence: number,
  step: number,
  centred = false,
) {
  const values = batch.e
  for (let o = first; o < end; o++) {
    const amplitude = 0.5 * persistence ** o,
      offset = centred ? 0.5 : 0
    noiseRow(values, X, Y, Z, count, scale * 2.03 ** o, seed + o * step)
    for (let i = 0; i < count; i++) out[i] += (values[i] - offset) * amplitude
  }
}
const octaveWeight = (count: number, persistence: number) => {
  let total = 0
  for (let o = 0; o < count; o++) total += 0.5 * persistence ** o
  return total
}

/** Domain for continents and coasts: the large warp plus a coastline warp. */
function coastDomain(
  definition: PlanetDefinition,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  coarse: Float64Array,
  count: number,
  batch: Batch,
) {
  const k = 0.16 + definition.terrain.warp * 0.4
  for (let i = 0; i < count; i++) {
    const o = i * Coarse.Count,
      warp = coarse[o + Coarse.CoastWarp]
    batch.CX[i] = X[i] + coarse[o + Coarse.WarpX] * 0.4 + warp * k
    batch.CY[i] = Y[i] + coarse[o + Coarse.WarpY] * 0.4 - warp * k * 0.8
    batch.CZ[i] = Z[i] + coarse[o + Coarse.WarpZ] * 0.4 + warp * k * 0.9
  }
}
const continentScale = (plan: Pick<TerrainPlan, 'definition' | 'island'>) => plan.definition.terrain.scale * (plan.island ? 1.25 : 0.85)

/** Smooth inputs at a row of directions, into a coarse grid row. */
function coarseInputs(plan: Pick<TerrainPlan, 'definition' | 'island'>, batch: Batch, count: number, out: Float32Array, offset: number) {
  const definition = plan.definition,
    seed = definition.terrain.seed,
    { X, Y, Z, a, coarse } = batch
  const write = (k: number, centred: boolean) => {
    for (let i = 0; i < count; i++) {
      const value = centred ? a[i] - 0.5 : a[i]
      out[offset + i * Coarse.Count + k] = value
      coarse[i * Coarse.Count + k] = value
    }
  }
  const fbm = (k: number, scale: number, seedValue: number, count_: number, centred = false, x = X, y = Y, z = Z) => {
    a.fill(0, 0, count)
    octaves(batch, a, x, y, z, count, scale, seedValue, 0, count_, 0.48, 1973)
    const weight = octaveWeight(count_, 0.48)
    for (let i = 0; i < count; i++) a[i] /= weight
    write(k, centred)
  }
  // Large-scale warp bends plate boundaries and continents alike.
  fbm(Coarse.WarpX, 1.7, seed ^ 0x51ed27, 3, true)
  fbm(Coarse.WarpY, 1.7, seed ^ 0x3c6ef3, 3, true)
  fbm(Coarse.WarpZ, 1.7, seed ^ 0x1f83d9, 3, true)
  fbm(Coarse.CoastWarp, 6.5, seed ^ 0x9e3779, 2, true)
  fbm(Coarse.BeltStrength, 9, seed ^ 0x7a3d1, 2)
  fbm(Coarse.OldMask, 2.3, seed ^ 0x1b873593, 2)
  // Same temperature noise as the renderer's per-pixel climate (biomeDetail.ts).
  fbm(Coarse.Temperature, 3.2, definition.climate.seed, 3)
  fbm(Coarse.Moisture, 2.9, definition.climate.seed ^ 0x159ac, 4)
  fbm(Coarse.CloudWarp, 2.1, seed ^ 0x873593, 2, true)
  fbm(Coarse.Province, 3.1, seed ^ 0x2f6b5a1, 3)
  fbm(Coarse.CrestPhase, 7.5, seed ^ 0x3a8f05c5, 1)
  // Low octaves of the detailed noises, finished per texel in `relief` and `surface`.
  coastDomain(definition, X, Y, Z, coarse, count, batch)
  a.fill(0, 0, count)
  octaves(batch, a, batch.CX, batch.CY, batch.CZ, count, continentScale(plan), seed, 0, 2, 0.48, 1973)
  write(Coarse.ContinentLow, false)
  a.fill(0, 0, count)
  octaves(batch, a, batch.CX, batch.CY, batch.CZ, count, 7, seed ^ 0x5be0cd19, 0, 1, 0.66, 3571, true)
  write(Coarse.HillsLow, false)
  for (let i = 0; i < count; i++) {
    const warp = coarse[i * Coarse.Count + Coarse.CloudWarp]
    batch.CX[i] = X[i] + warp * 0.7
    batch.CZ[i] = Z[i] - warp * 0.6
  }
  a.fill(0, 0, count)
  octaves(batch, a, batch.CX, Y, batch.CZ, count, 5.4, definition.clouds.seed, 0, 2, 0.48, 1973)
  write(Coarse.CloudLow, false)
}

/**
 * The plate that owns a direction, from the smooth inputs of point `index`
 * in `coarse` (a batch's, as `placePoints` fills them). `warped` receives the
 * warped direction ownership is decided at.
 */
export function plateOwner(
  plates: Plates,
  x: number,
  y: number,
  z: number,
  coarse: ArrayLike<number>,
  index: number,
  warped: Float64Array,
) {
  const centre = plates.centre,
    offset = index * Coarse.Count
  // The large warp bends plate edges; the coastline warp keeps them from running straight.
  const wiggle = coarse[offset + Coarse.CoastWarp] * 0.12
  let qx = x + coarse[offset + Coarse.WarpX] * 0.42 + wiggle,
    qy = y + coarse[offset + Coarse.WarpY] * 0.42 - wiggle,
    qz = z + coarse[offset + Coarse.WarpZ] * 0.42 + wiggle * 0.5
  const ql = 1 / Math.hypot(qx, qy, qz)
  qx *= ql
  qy *= ql
  qz *= ql
  let own = 0,
    ownDot = -2
  for (let p = 0; p < plates.count; p++) {
    const d = qx * centre[p * 3] + qy * centre[p * 3 + 1] + qz * centre[p * 3 + 2]
    if (d > ownDot) {
      ownDot = d
      own = p
    }
  }
  warped[0] = qx
  warped[1] = qy
  warped[2] = qz
  return own
}

/**
 * Plate geometry at each direction: crust bias, mountain belts, island arcs,
 * seafloor features, rifts and the distance to the nearest plate edge.
 */
function plateFeatures(
  plates: Plates,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  coarse: Float64Array,
  count: number,
  out: Float64Array,
) {
  const { count: plateCount, centre, spin, continental, crust, buoyancy, inverseSeparation } = plates
  const distances = new Float64Array(plateCount),
    q = new Float64Array(3)
  for (let i = 0; i < count; i++) {
    const o = i * Coarse.Count
    const own = plateOwner(plates, X[i], Y[i], Z[i], coarse, i, q)
    const qx = q[0],
      qy = q[1],
      qz = q[2]
    const ox = centre[own * 3],
      oy = centre[own * 3 + 1],
      oz = centre[own * 3 + 2]
    // Distance to each neighbour's bisector plane; inside the convex cell the
    // minimum is the distance to the plate edge.
    let nearest = Infinity
    for (let p = 0; p < plateCount; p++) {
      const d =
        p === own
          ? Infinity
          : (qx * (ox - centre[p * 3]) + qy * (oy - centre[p * 3 + 1]) + qz * (oz - centre[p * 3 + 2])) *
            inverseSeparation[own * plateCount + p]
      distances[p] = d
      if (d < nearest) nearest = d
    }
    const ownContinental = continental[own] === 1
    let b = crust[own],
      m = 0,
      a = 0,
      s = 0,
      r = 0,
      weightSum = 0
    const strengthAlong = 0.7 + coarse[o + Coarse.BeltStrength] * 0.6
    for (let p = 0; p < plateCount; p++) {
      const d = distances[p]
      if (d > nearest + 0.1 || d > 0.32) continue
      const weight = Math.exp(-(d - nearest) / 0.022)
      weightSum += weight
      const otherContinental = continental[p] === 1
      // Crust type blends across the boundary over a wide margin.
      b += weight * 0.5 * (1 - smooth(0, 0.16, d)) * (crust[p] - crust[own])
      // Relative motion of this plate against the neighbour at this point.
      const sx = spin[own * 3] - spin[p * 3],
        sy = spin[own * 3 + 1] - spin[p * 3 + 1],
        sz = spin[own * 3 + 2] - spin[p * 3 + 2]
      const vx = sy * qz - sz * qy,
        vy = sz * qx - sx * qz,
        vz = sx * qy - sy * qx
      let tx = centre[p * 3] - ox,
        ty = centre[p * 3 + 1] - oy,
        tz = centre[p * 3 + 2] - oz
      const along = tx * qx + ty * qy + tz * qz
      tx -= qx * along
      ty -= qy * along
      tz -= qz * along
      const tl = 1 / Math.max(1e-9, Math.hypot(tx, ty, tz))
      const convergence = Math.max(-1, Math.min(1, ((vx * tx + vy * ty + vz * tz) * tl) / 0.9))
      if (convergence > 0.06) {
        const strength = smooth(0.06, 0.7, convergence) * weight * strengthAlong
        if (ownContinental && otherContinental) {
          // Collision: a high belt on both sides, foothills and a plateau behind.
          m += strength * (bump(d, 0.012, 0.045) + 0.38 * bump(d, 0.06, 0.1))
        } else {
          const ownSinks = ownContinental ? false : otherContinental ? true : buoyancy[own] < buoyancy[p]
          const x = ownSinks ? -d : d
          s -= strength * bump(x, -0.014, 0.013)
          if (ownContinental || otherContinental) m += strength * (bump(x, 0.05, 0.032) + 0.32 * bump(x, 0.1, 0.07))
          else a += strength * bump(x, 0.04, 0.022)
        }
      } else if (convergence < -0.06) {
        const strength = smooth(0.06, 0.7, -convergence) * weight
        if (!ownContinental && !otherContinental) s += strength * (bump(d, 0, 0.06) - 0.6 * bump(d, 0, 0.007))
        // Continental rifts: a broad sunken basin with raised shoulders, not a crack.
        else r += strength * (bump(d, 0, 0.04) - 0.3 * bump(d, 0.07, 0.03))
      } else s -= 0.25 * (Math.hypot(vx, vy, vz) / 1.3) * weight * bump(d, 0, 0.008)
    }
    if (weightSum > 1) {
      const scale = 1 / weightSum
      m *= scale
      a *= scale
      s *= scale
      r *= scale
    }
    const k = i * Plate.Count
    out[k + Plate.Bias] = b
    out[k + Plate.Mountain] = m
    out[k + Plate.Arc] = a
    out[k + Plate.Seafloor] = s
    out[k + Plate.Rift] = r
    out[k + Plate.Edge] = nearest
  }
}

/** Two adjacent plate rows always occupy different slots. Compute each
 * once per band, using the batch before placing the full texel row. */
function plateNodeRows(plan: TerrainPlan, batch: Batch) {
  const { cos, sin } = longitudeTable(PLATE_WIDTH)
  const { X, Y, Z, coarse } = batch
  const rows = [new Float64Array(PLATE_WIDTH * Plate.Count), new Float64Array(PLATE_WIDTH * Plate.Count)]
  const cached = [-1, -1]
  return (j: number) => {
    const slot = j & 1,
      out = rows[slot]
    if (cached[slot] === j) return out
    const latitude = ((j + 0.5) / PLATE_HEIGHT - 0.5) * Math.PI,
      cy = Math.cos(latitude),
      ny = Math.sin(latitude),
      gy = node(j * 2 + 0.5, BLOCK)
    for (let i = 0; i < PLATE_WIDTH; i++) {
      X[i] = cy * cos[i]
      Y[i] = ny
      Z[i] = cy * sin[i]
      gridLookup(plan.coarse, GRID_WIDTH, GRID_HEIGHT, Coarse.Count, node(i * 2 + 0.5, BLOCK), gy, coarse, i * Coarse.Count)
    }
    plateFeatures(plan.plates, X, Y, Z, coarse, PLATE_WIDTH, out)
    cached[slot] = j
    return out
  }
}

/** One grid row interpolated to fractional row `gy`, for x-only lookups along a texel row. */
function gridRow(grid: Float32Array | Float64Array, width: number, height: number, channels: number, gy: number, out: Float64Array) {
  const y = Math.min(height - 1, Math.max(0, gy))
  const j0 = Math.min(height - 2, Math.floor(y)),
    fy = Math.min(1, y - j0)
  for (let k = 0; k < width * channels; k++) {
    const top = grid[j0 * width * channels + k]
    out[k] = top + (grid[(j0 + 1) * width * channels + k] - top) * fy
  }
}
/** Linear lookup along one interpolated grid row (wrapping), after `gridRow`. */
function rowLookup(row: Float64Array, width: number, channels: number, gx: number, out: Float64Array, offset: number) {
  const i0 = Math.floor(gx),
    fx = gx - i0,
    left = (((i0 % width) + width) % width) * channels,
    right = ((((i0 + 1) % width) + width) % width) * channels
  for (let k = 0; k < channels; k++) out[offset + k] = row[left + k] + (row[right + k] - row[left + k]) * fx
}

/**
 * Place texel row `y` of the canonical field: directions, smooth inputs and
 * interpolated plate features. Bilinear lookups are split into a row pass and
 * an along-row pass; `placePoints` computes the same interpolation per point.
 */
export function createRowPlacer(plan: TerrainPlan, batch: Batch) {
  const { cos, sin } = longitudeTable(FIELD_WIDTH)
  const plateRow = plateNodeRows(plan, batch)
  const plates = new Float64Array(PLATE_WIDTH * Plate.Count),
    coarse = new Float64Array(GRID_WIDTH * Coarse.Count),
    wind = new Float64Array(GRID_WIDTH)
  return (y: number) => {
    const latitude = ((y + 0.5) / FIELD_HEIGHT - 0.5) * Math.PI,
      cy = Math.cos(latitude),
      ny = Math.sin(latitude),
      gy = node(y, BLOCK),
      py = Math.min(PLATE_HEIGHT - 1, Math.max(0, node(y, 2)))
    const j0 = Math.min(PLATE_HEIGHT - 2, Math.floor(py))
    const top = plateRow(j0),
      bottom = plateRow(j0 + 1),
      fy = Math.min(1, py - j0)
    for (let k = 0; k < plates.length; k++) plates[k] = top[k] + (bottom[k] - top[k]) * fy
    gridRow(plan.coarse, GRID_WIDTH, GRID_HEIGHT, Coarse.Count, gy, coarse)
    gridRow(plan.wind, GRID_WIDTH, GRID_HEIGHT, 1, gy, wind)
    for (let x = 0; x < FIELD_WIDTH; x++) {
      batch.X[x] = cy * cos[x]
      batch.Y[x] = ny
      batch.Z[x] = cy * sin[x]
      rowLookup(coarse, GRID_WIDTH, Coarse.Count, node(x, BLOCK), batch.coarse, x * Coarse.Count)
      rowLookup(wind, GRID_WIDTH, 1, node(x, BLOCK), batch.windMoisture, x)
      rowLookup(plates, PLATE_WIDTH, Plate.Count, node(x, 2), batch.plate, x * Plate.Count)
    }
  }
}

/** Place arbitrary directions, interpolated as field texels at the same position are. */
export function placePoints(plan: TerrainPlan, batch: Batch, points: readonly Direction[]) {
  const count = points.length,
    nodes = count * 4
  const X = new Float64Array(nodes),
    Y = new Float64Array(nodes),
    Z = new Float64Array(nodes),
    coarse = new Float64Array(nodes * Coarse.Count),
    features = new Float64Array(nodes * Plate.Count),
    fractions = new Float64Array(count * 2)
  points.forEach((n, i) => {
    batch.X[i] = n[0]
    batch.Y[i] = n[1]
    batch.Z[i] = n[2]
    const tx = (Math.atan2(n[2], n[0]) / (2 * Math.PI) + 0.5) * FIELD_WIDTH - 0.5,
      ty = (Math.asin(Math.max(-1, Math.min(1, n[1]))) / Math.PI + 0.5) * FIELD_HEIGHT - 0.5
    const gx = node(tx, BLOCK),
      gy = node(ty, BLOCK)
    gridLookup(plan.coarse, GRID_WIDTH, GRID_HEIGHT, Coarse.Count, gx, gy, batch.coarse, i * Coarse.Count, 'yx')
    gridLookup(plan.wind, GRID_WIDTH, GRID_HEIGHT, 1, gx, gy, batch.windMoisture, i, 'yx')
    const px = node(tx, 2),
      py = Math.min(PLATE_HEIGHT - 1, Math.max(0, node(ty, 2)))
    const i0 = Math.floor(px),
      j0 = Math.min(PLATE_HEIGHT - 2, Math.floor(py))
    fractions[i * 2] = px - i0
    fractions[i * 2 + 1] = Math.min(1, py - j0)
    for (let corner = 0; corner < 4; corner++) {
      const ni = (((i0 + (corner & 1)) % PLATE_WIDTH) + PLATE_WIDTH) % PLATE_WIDTH,
        nj = j0 + (corner >> 1),
        k = i * 4 + corner
      const latitude = ((nj + 0.5) / PLATE_HEIGHT - 0.5) * Math.PI,
        longitude = ((ni + 0.5) / PLATE_WIDTH - 0.5) * Math.PI * 2
      X[k] = Math.cos(latitude) * Math.cos(longitude)
      Y[k] = Math.sin(latitude)
      Z[k] = Math.cos(latitude) * Math.sin(longitude)
      gridLookup(
        plan.coarse,
        GRID_WIDTH,
        GRID_HEIGHT,
        Coarse.Count,
        node(ni * 2 + 0.5, BLOCK),
        node(nj * 2 + 0.5, BLOCK),
        coarse,
        k * Coarse.Count,
      )
    }
  })
  plateFeatures(plan.plates, X, Y, Z, coarse, nodes, features)
  for (let i = 0; i < count; i++) {
    const fx = fractions[i * 2],
      fy = fractions[i * 2 + 1]
    for (let k = 0; k < Plate.Count; k++) {
      const a = i * 4 * Plate.Count + k,
        b = a + Plate.Count
      const left = features[a] + (features[a + 2 * Plate.Count] - features[a]) * fy,
        right = features[b] + (features[b + 2 * Plate.Count] - features[b]) * fy
      batch.plate[i * Plate.Count + k] = left + (right - left) * fx
    }
  }
}

/** Musgrave-style ridged multifractal: sharp crests, broad valleys. */
function ridged(
  batch: Batch,
  out: Float64Array,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  count: number,
  scale: number,
  seed: number,
  octaveCount: number,
) {
  const { b: weight, c: signalRow } = batch
  out.fill(0, 0, count)
  weight.fill(1, 0, count)
  let amplitude = 0.5,
    total = 0
  for (let o = 0; o < octaveCount; o++) {
    noiseRow(signalRow, X, Y, Z, count, scale, seed + o * 7919)
    for (let i = 0; i < count; i++) {
      let signal = 1 - Math.abs(signalRow[i] * 2 - 1)
      signal *= signal * weight[i]
      weight[i] = clamp(signal * 1.8)
      out[i] += signal * amplitude
    }
    total += amplitude
    amplitude *= 0.5
    scale *= 2.07
  }
  for (let i = 0; i < count; i++) out[i] /= total
}

/** How strongly coastal detail applies at a base relief this far from the shore. */
const coastal = (offset: number) => Math.exp(-(offset * offset) / 0.02)
const COASTAL_REACH = 0.34
const COAST_PERSISTENCE = 0.72
/** Coastal detail: bays, peninsulas, sounds and small islands at several scales, and fjords. */
function coastDetail(
  plan: TerrainPlan,
  batch: Batch,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  count: number,
  mountain: (i: number) => number,
  out: Float64Array,
) {
  const definition = plan.definition,
    seed = definition.terrain.seed
  out.fill(0, 0, count)
  octaves(batch, out, X, Y, Z, count, 8, seed ^ 0x7f4a7c15, 0, 4, COAST_PERSISTENCE, 3571, true)
  const weight = octaveWeight(4, COAST_PERSISTENCE),
    gain = (0.6 + definition.terrain.warp * 0.6) / weight
  // Fjords: narrow branching inlets cut into high-latitude and mountainous coasts.
  const fjords = batch.d
  noiseRow(fjords, X, Y, Z, count, 26, seed ^ 0x68e31da4)
  for (let i = 0; i < count; i++) {
    const zone = Math.max(smooth(0.5, 0.72, Math.abs(Y[i])), clamp(mountain(i) * 2)) * (plan.island ? 0.5 : 1)
    const fjord = (1 - smooth(0, 0.1, Math.abs(fjords[i] * 2 - 1))) * zone
    out[i] = out[i] * gain - fjord * 0.16
  }
}

/**
 * Relief before hypsometry for `count` placed directions. With `measure`
 * (the plan, before its shore is known), coastal detail is computed for every
 * point and left apart in `detail`; otherwise it is added near the shore only.
 */
function relief(plan: TerrainPlan, batch: Batch, count: number, measure = false) {
  const definition = plan.definition,
    seed = definition.terrain.seed,
    island = plan.island
  const { X, Y, Z, coarse, plate, CX, CY, CZ, a, d, detail, relief: out, ridge } = batch
  coastDomain(definition, X, Y, Z, coarse, count, batch)
  // Continents: warped fBm (low octaves from the plan). Island worlds use a finer one.
  for (let i = 0; i < count; i++) out[i] = coarse[i * Coarse.Count + Coarse.ContinentLow]
  octaves(batch, out, CX, CY, CZ, count, continentScale(plan), seed, 2, 5, 0.48, 1973)
  const continentWeight = octaveWeight(5, 0.48)
  // Crests, valleys and island arcs only where there are belts or arcs; older
  // ranges only inside their mask. Each runs on a compacted list of points.
  d.fill(0, 0, count)
  a.fill(0, 0, count)
  detail.fill(0, 0, count)
  const belts = gather(batch, count, i => plate[i * Plate.Count + Plate.Mountain] + plate[i * Plate.Count + Plate.Arc] > 0.02)
  if (belts.count) {
    const { X: PX, Y: PY, Z: PZ, count: n, index } = belts
    const { crest, values } = batch.subset
    // Ridged crests, loosely aligned with the plate edge.
    ridged(batch, crest, PX, PY, PZ, n, 13, seed ^ 0x4f1bbcdc, 3)
    // Island arcs use the original directions. Then reuse those slots
    // for the warped directions that cut transverse valleys.
    noiseRow(values, PX, PY, PZ, n, 38, seed ^ 0x6a09e6)
    for (let k = 0; k < n; k++) {
      const i = index[k]
      detail[i] = values[k]
      PX[k] = CX[i]
      PY[k] = CY[i]
      PZ[k] = CZ[i]
    }
    noiseRow(values, PX, PY, PZ, n, 21, seed ^ 0x1d2e3f4a)
    for (let k = 0; k < n; k++) {
      const i = index[k]
      const phase = plate[i * Plate.Count + Plate.Edge] * 30 + (coarse[i * Coarse.Count + Coarse.CrestPhase] - 0.5) * 3.2
      const lines = 1 - Math.abs(Math.sin(Math.PI * phase))
      d[i] = crest[k] * (0.62 + 0.38 * lines) * (0.38 + 0.62 * smooth(0.02, 0.3, Math.abs(values[k] * 2 - 1)))
    }
  }
  // Worn-down older ranges inside plates.
  const older = gather(batch, count, i => coarse[i * Coarse.Count + Coarse.OldMask] > 0.52, CX, CY, CZ)
  if (older.count) {
    const { values } = batch.subset
    ridged(batch, values, older.X, older.Y, older.Z, older.count, 5.5, seed ^ 0x2545f491, 2)
    for (let k = 0; k < older.count; k++) a[older.index[k]] = values[k]
  }
  // Hills (low octave from the plan): rugged worlds (higher contrast) are rough everywhere.
  const hills = batch.temperature
  for (let i = 0; i < count; i++) hills[i] = coarse[i * Coarse.Count + Coarse.HillsLow]
  octaves(batch, hills, CX, CY, CZ, count, 7, seed ^ 0x5be0cd19, 1, 4, 0.66, 3571, true)
  const hillGain = (0.09 + Math.max(0, definition.terrain.contrast - 1.4) * 0.2) / octaveWeight(4, 0.66)
  for (let i = 0; i < count; i++) {
    const o = i * Coarse.Count,
      k = i * Plate.Count
    const continent = out[i] / continentWeight - 0.5
    const m = plate[k + Plate.Mountain],
      arc = plate[k + Plate.Arc]
    const crest = d[i]
    const old = smooth(0.52, 0.72, coarse[o + Coarse.OldMask]) * a[i]
    // Arcs are chains of separate islands, not walls.
    const islands = arc > 0.02 ? smooth(0.5, 0.72, detail[i]) : 0
    // Archipelago worlds: provinces of scattered islands between open ocean.
    const province = island ? (coarse[o + Coarse.Province] - 0.5) * 0.5 : 0
    out[i] =
      plate[k + Plate.Bias] +
      province +
      continent * 1.55 +
      m * (0.1 + crest * 1.05) +
      arc * (0.06 + islands * (island ? 0.75 : 0.55)) -
      plate[k + Plate.Rift] * 0.22 +
      old * 0.16 +
      hills[i] * hillGain * (1 + m * 3)
    ridge[i] = clamp(m * (0.5 + crest) + arc * islands * 0.8 + old * 0.45)
  }
  const mountain = (i: number) => plate[i * Plate.Count + Plate.Mountain]
  if (measure) {
    coastDetail(plan, batch, CX, CY, CZ, count, mountain, detail)
    return
  }
  // Coastal detail only where it can matter, on a compacted list of points.
  const shore = gather(batch, count, i => Math.abs(out[i] - plan.shore) < COASTAL_REACH, CX, CY, CZ)
  if (!shore.count) return
  const { values } = batch.subset
  coastDetail(plan, batch, shore.X, shore.Y, shore.Z, shore.count, k => mountain(shore.index[k]), values)
  for (let k = 0; k < shore.count; k++) {
    const i = shore.index[k]
    out[i] += coastal(out[i] - plan.shore) * values[k]
  }
}

/** The points of a batch that pass `keep`, with their directions (or another domain) copied in order. */
function gather(batch: Batch, count: number, keep: (i: number) => boolean, X = batch.X, Y = batch.Y, Z = batch.Z) {
  const { index, X: PX, Y: PY, Z: PZ } = batch.subset
  let n = 0
  for (let i = 0; i < count; i++) {
    if (!keep(i)) continue
    index[n] = i
    PX[n] = X[i]
    PY[n] = Y[i]
    PZ[n] = Z[i]
    n++
  }
  return { count: n, index, X: PX, Y: PY, Z: PZ }
}

/** Hypsometric curve: most land is low, a few crests are high; the sea has a shelf, a shelf break and an abyss. */
function heightAt(plan: TerrainPlan, relief: number, seafloor: number): number {
  const sea = plan.definition.terrain.sea,
    r = relief - plan.coast
  if (r >= 0) {
    // A linear part keeps lowland relief resolvable in bytes right up to the shore.
    const x = r / plan.peak
    return sea + 0.001 + (1 - sea) * Math.min(0.97, 0.01 + 0.8 * (0.3 * x + 0.7 * Math.pow(x, 1.7)))
  }
  const y = -r / plan.abyss
  const depth = 0.012 + 0.03 * smooth(0, 0.1, y) + 0.24 * smooth(0.1, 0.26, y) + 0.06 * smooth(0.3, 1, y)
  return Math.max(0.01, Math.min(sea - 0.002, sea - depth + smooth(0.12, 0.3, y) * seafloor * 0.13))
}

/** Elevation, moisture, temperature and ridge for placed directions. */
export function ground(plan: TerrainPlan, batch: Batch, count: number) {
  const definition = plan.definition,
    c = definition.climate,
    sea = definition.terrain.sea
  const { Y, coarse, plate, windMoisture, elevation, moisture, temperature, ridge } = batch
  relief(plan, batch, count)
  for (let i = 0; i < count; i++) {
    const o = i * Coarse.Count
    const e = heightAt(plan, batch.relief[i], plate[i * Plate.Count + Plate.Seafloor])
    const altitude = Math.max(0, (e - sea) / (1 - sea))
    const latitude = Math.abs(Y[i])
    elevation[i] = e
    temperature[i] = clamp(
      c.warmth - c.latitudeCooling * latitude ** 1.65 - altitude * c.lapse + (coarse[o + Coarse.Temperature] - 0.5) * 0.23,
    )
    // Wetter equatorial band, dry subtropics, wind-carried rain and rain shadows.
    const equatorial = 1 - smooth(0.09, 0.31, latitude)
    const subtropical = smooth(0.13, 0.3, latitude) * (1 - smooth(0.38, 0.6, latitude))
    moisture[i] = clamp(
      c.wetness +
        windMoisture[i] * 0.17 +
        (coarse[o + Coarse.Moisture] - 0.5) * 1.35 +
        equatorial * 0.13 -
        subtropical * 0.2 -
        altitude * 0.13,
    )
    ridge[i] = clamp(0.5 + ridge[i] * 0.5)
  }
}

/** Full surface samples, including the cloud field skipped by blueprints. */
export function surface(plan: TerrainPlan, batch: Batch, count: number) {
  ground(plan, batch, count)
  const { X, Y, Z, coarse, cloud, CX, CZ } = batch
  for (let i = 0; i < count; i++) {
    const o = i * Coarse.Count
    const warp = coarse[o + Coarse.CloudWarp]
    CX[i] = X[i] + warp * 0.7
    CZ[i] = Z[i] - warp * 0.6
    cloud[i] = coarse[o + Coarse.CloudLow]
  }
  octaves(batch, cloud, CX, Y, CZ, count, 5.4, plan.definition.clouds.seed, 2, 5, 0.48, 1973)
  const cloudWeight = octaveWeight(5, 0.48)
  for (let i = 0; i < count; i++) cloud[i] /= cloudWeight
}

/** Relative contributions of the seven land biomes at a sampled point. */
export type BiomeWeights = { desert: number; grass: number; forest: number; jungle: number; tundra: number; rock: number; snow: number }
/** The renderer's per-pixel biome detail (biomeDetail.ts) mirrors these rules. */
export function biomeWeights(temperature: number, moisture: number, altitude: number, ridge: number): BiomeWeights {
  const snow = 1 - smooth(0.12, 0.27, temperature)
  const tundra = (1 - snow) * (1 - smooth(0.25, 0.4, temperature))
  const rock = (1 - snow - tundra) * smooth(0.31, 0.59, altitude) * smooth(0.62, 0.92, ridge) * 0.86
  const available = Math.max(0, 1 - snow - tundra - rock)
  const vegetation = smooth(0.19, 0.49, moisture)
  const forestMix = smooth(0.46, 0.72, moisture)
  const tropical = smooth(0.58, 0.83, temperature)
  const forest = available * vegetation * forestMix
  return {
    snow,
    tundra,
    rock,
    desert: available * (1 - vegetation),
    grass: available * vegetation * (1 - forestMix),
    forest: forest * (1 - tropical),
    jungle: forest * tropical,
  }
}
/** Compute ice coverage from the generator's temperature value. */
export const iceCover = (temperature: number) => 1 - smooth(0.1, 0.2, temperature)
/** Field channels are bytes of values in [0, 1]. */
export const byte = (v: number) => Math.round(clamp(v) * 255)
/** An sRGB palette colour in linear light, as the field's biome colours are stored. */
export function linearColour(hex: string): readonly [number, number, number] {
  const v = parseInt(hex.slice(1), 16)
  return [v >>> 16, (v >>> 8) & 255, v & 255].map(value => {
    const s = value / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as unknown as readonly [number, number, number]
}

/** Area-weighted quantiles of `values` (ascending `qs`), resolved to 1/16384 of their range. */
function quantiles(values: Float64Array, weights: Float64Array, qs: readonly number[]): number[] {
  let lo = Infinity,
    hi = -Infinity,
    total = 0
  for (let i = 0; i < values.length; i++) {
    lo = Math.min(lo, values[i])
    hi = Math.max(hi, values[i])
    total += weights[i]
  }
  const bins = 16384,
    histogram = new Float64Array(bins),
    span = Math.max(1e-9, hi - lo)
  for (let i = 0; i < values.length; i++) histogram[Math.min(bins - 1, Math.floor(((values[i] - lo) / span) * bins))] += weights[i]
  const result: number[] = []
  let sum = 0,
    k = 0
  for (let b = 0; b < bins && k < qs.length; b++) {
    sum += histogram[b]
    while (k < qs.length && sum >= qs[k] * total) {
      result.push(lo + ((b + 1) / bins) * span)
      k++
    }
  }
  while (result.length < qs.length) result.push(hi)
  return result
}

/** Prevailing wind per grid step: [eastward, northward]. Trades, westerlies, polar easterlies. */
function wind(latitude: number): [number, number] {
  const a = Math.abs(latitude),
    poleward = Math.sign(latitude)
  if (a < 0.52) return [-1, -0.38 * poleward]
  if (a < 1.05) return [1, 0.32 * poleward]
  return [-1, -0.3 * poleward]
}

/** Moisture picked up over water and rained out on rising ground, marched upwind on the coarse grid. */
function windMoisture(plan: TerrainPlan, heights: Float64Array): Float32Array {
  const sea = plan.definition.terrain.sea,
    out = new Float32Array(GRID_WIDTH * GRID_HEIGHT),
    steps = 9
  for (let j = 0; j < GRID_HEIGHT; j++) {
    const latitude = ((j + 0.5) / GRID_HEIGHT - 0.5) * Math.PI
    const [east, north] = wind(latitude)
    const stepX = east / Math.max(0.25, Math.cos(latitude)),
      stepY = north
    for (let i = 0; i < GRID_WIDTH; i++) {
      let q = 0.55,
        rain = 0,
        previous = 0
      for (let s = steps; s >= 0; s--) {
        const sx = (((Math.round(i - stepX * s) % GRID_WIDTH) + GRID_WIDTH) % GRID_WIDTH) | 0,
          sy = Math.min(GRID_HEIGHT - 1, Math.max(0, Math.round(j - stepY * s)))
        const e = heights[sy * GRID_WIDTH + sx]
        if (e < sea) q += (1 - q) * 0.38
        else {
          rain = q * Math.min(0.6, Math.max(0, e - previous) * 5)
          q -= rain * 0.85 + q * 0.06
        }
        previous = Math.max(e, sea)
      }
      out[j * GRID_WIDTH + i] = q + rain * 1.4
    }
  }
  // Soften, then normalise over land so the saved wetness keeps its meaning.
  const copy = new Float32Array(out.length)
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < GRID_HEIGHT; j++)
      for (let i = 0; i < GRID_WIDTH; i++) {
        let sum = 0
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++)
            sum += out[Math.min(GRID_HEIGHT - 1, Math.max(0, j + dj)) * GRID_WIDTH + ((i + di + GRID_WIDTH) % GRID_WIDTH)]
        copy[j * GRID_WIDTH + i] = sum / 9
      }
    out.set(copy)
  }
  let mean = 0,
    square = 0,
    count = 0
  for (let k = 0; k < out.length; k++)
    if (heights[k] >= sea) {
      mean += out[k]
      square += out[k] * out[k]
      count++
    }
  mean /= Math.max(1, count)
  const spread = Math.sqrt(Math.max(1e-6, square / Math.max(1, count) - mean * mean))
  for (let k = 0; k < out.length; k++) out[k] = (out[k] - mean) / spread
  return out
}

/** Measure a world on the coarse grid: its plates, smooth inputs, coast, hypsometry and winds. */
export function terrainPlan(definition: PlanetDefinition): TerrainPlan {
  const land = targetLandShare(definition),
    island = isIsland(definition)
  const cells = GRID_WIDTH * GRID_HEIGHT
  const batch = new Batch(GRID_WIDTH)
  const coarse = new Float32Array(cells * Coarse.Count)
  const plan = {
    definition,
    island,
    land,
    plates: createPlates(definition, land),
    coarse,
    wind: new Float32Array(cells) as Float32Array,
    shore: 0,
    coast: 0,
    peak: 1,
    abyss: 1,
  }
  // Relief on the grid, with its coastal detail kept apart until the shore is known.
  const base = new Float64Array(cells),
    detail = new Float64Array(cells),
    seafloor = new Float64Array(cells),
    weights = new Float64Array(cells)
  const { cos, sin } = longitudeTable(GRID_WIDTH)
  for (let j = 0; j < GRID_HEIGHT; j++) {
    const latitude = ((j + 0.5) / GRID_HEIGHT - 0.5) * Math.PI,
      cy = Math.cos(latitude),
      ny = Math.sin(latitude)
    for (let i = 0; i < GRID_WIDTH; i++) {
      batch.X[i] = cy * cos[i]
      batch.Y[i] = ny
      batch.Z[i] = cy * sin[i]
    }
    coarseInputs(plan, batch, GRID_WIDTH, coarse, j * GRID_WIDTH * Coarse.Count)
    plateFeatures(plan.plates, batch.X, batch.Y, batch.Z, batch.coarse, GRID_WIDTH, batch.plate)
    relief(plan, batch, GRID_WIDTH, true)
    base.set(batch.relief.subarray(0, GRID_WIDTH), j * GRID_WIDTH)
    detail.set(batch.detail.subarray(0, GRID_WIDTH), j * GRID_WIDTH)
    for (let i = 0; i < GRID_WIDTH; i++) seafloor[j * GRID_WIDTH + i] = batch.plate[i * Plate.Count + Plate.Seafloor]
    weights.fill(cy, j * GRID_WIDTH, (j + 1) * GRID_WIDTH)
  }
  plan.shore = quantiles(base, weights, [1 - land])[0]
  const full = base.map((value, k) => value + coastal(value - plan.shore) * detail[k])
  const [abyss, coast, peak] = quantiles(full, weights, [0.04, 1 - land, 1 - land * 0.004])
  plan.coast = coast
  plan.peak = Math.max(1e-3, peak - coast)
  plan.abyss = Math.max(1e-3, coast - abyss)
  const heights = full.map((value, k) => heightAt(plan, value, seafloor[k]))
  plan.wind = windMoisture(plan, heights)
  return plan
}

const plans: { key: string; plan: TerrainPlan }[] = []
/** Plans for point queries, kept for the few most recent worlds. */
export function cachedTerrainPlan(definition: PlanetDefinition): TerrainPlan {
  const key = JSON.stringify(definition)
  const found = plans.find(entry => entry.key === key)
  if (found) return found.plan
  // A cloned or JSON-loaded body can still be mutable. A later edit must
  // never alter the plan held under the previous definition's key.
  const plan = terrainPlan(parsePlanetDefinition(definition))
  plans.unshift({ key, plan })
  plans.length = Math.min(plans.length, 4)
  return plan
}
