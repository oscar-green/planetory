import { fbmRow, hash, longitudeTable } from '../generator/noise.js'
import { blur, MinHeap } from './grid.js'
import { buildSeaGlow } from './seaGlow.js'
import { buildSettlements } from './settlements.js'
import { buildLava } from './lava.js'

/*
 * Cosmetic land maps derived once from a solid world's canonical field, in the
 * surface worker: drainage (rivers, lakes, carved valleys), the broad relief
 * the shader's erosion follows, and horizon angles for terrain shadows. Pure
 * typed-array arithmetic, no three.js. Nothing here feeds back into geography,
 * placement or the land/water decision; it only dresses land the field has.
 *
 * Drainage steps on the equirectangular grid (longitude wraps, rows stop at the
 * poles, east-west cell width shrinks with cos(latitude)):
 * 1. Height as the shader reconstructs it at texel centres (B-spline [1,4,1]/6),
 *    plus a cosmetic perturbation larger than an 8-bit step, so flats and
 *    quantisation terraces drain along meanders rather than straight lines.
 * 2. Priority-flood depression filling from every coastal water cell
 *    (Barnes, Lehman and Mulla 2014). Filled minus original depth marks lakes.
 * 3. Downhill drainage (D8) weighted by local bed softness; rain-weighted accumulation.
 * 4. A few implicit stream-power steps on a copy (Braun and Willett 2013) give
 *    each valley its depth.
 * 5. River cells get a smoothed centreline point, so the shader draws curves.
 *
 * The shading height is the canonical height minus that valley depth. Erosion
 * steers its gullies down its slope and the horizon bake casts shadows from it,
 * so gullies, valleys and shadows describe one terrain.
 */

export const LAND_MAPS_VERSION = 10
/** Height of the canonical field in planet radii, as the shader's bump uses it. */
export const LAND_RELIEF = 0.034
export const HORIZON_DIRECTIONS = 8
/** Encoded horizon elevation range, radians. */
export const HORIZON_MIN = -0.2
export const HORIZON_RANGE = 1.0
/** Relief slopes are stored as sign(g)*sqrt(|g|/SLOPE_RANGE), in height units per radian. */
export const SLOPE_RANGE = 48
/** The light map: two horizon tiles, one relief tile and the sea-glow tile stacked vertically. */
export const LIGHT_WIDTH = 512
export const LIGHT_TILE_HEIGHT = 256
export const LIGHT_TILES = 4

/**
 * - rivers (texel fetch only, field size): R = downstream code (low 4 bits, 0 none) | 16 river | 32 river nearby,
 *   G = flow strength, B/A = centreline offset within the cell.
 * - water (filtered, field size): R = lake depth, G = water influence, B = valley depth, A = mean river coverage;
 *   depths as fractions of LAKE_DEPTH and VALLEY_DEPTH.
 * - light (filtered, LIGHT_WIDTH x LIGHT_TILES*LIGHT_TILE_HEIGHT): tiles 0 and 1 hold eight horizon
 *   elevations (east, north-east, north, ... south-east); tile 2 holds the shading height's east/north slope
 *   (R, G) and ruggedness (B, local relief range); tile 3 is the sea-glow map for bioluminescent seas
 *   (seaGlow.ts).
 * - lights (texel fetch only, field size): the settlement map for night lights (settlements.ts).
 * - lava (half the field's width, 1.5 times its height): the lava map's area and line tiles (lava.ts).
 */
export type LandMaps = {
  version: number
  rivers: Uint8Array<ArrayBuffer>
  water: Uint8Array<ArrayBuffer>
  light: Uint8Array<ArrayBuffer>
  lights: Uint8Array<ArrayBuffer>
  lava: Uint8Array<ArrayBuffer>
}
export type LandTiming = { drainage: number; settlements: number; relief: number; maps: number }

export function validLandMaps(value: unknown, width: number, height: number): value is LandMaps {
  if (!value || typeof value !== 'object') return false
  const v = value as LandMaps
  return (
    v.version === LAND_MAPS_VERSION &&
    v.rivers instanceof Uint8Array &&
    v.rivers.length === width * height * 4 &&
    v.water instanceof Uint8Array &&
    v.water.length === width * height * 4 &&
    v.light instanceof Uint8Array &&
    v.light.length === LIGHT_WIDTH * LIGHT_TILE_HEIGHT * LIGHT_TILES * 4 &&
    v.lights instanceof Uint8Array &&
    v.lights.length === width * height * 4 &&
    v.lava instanceof Uint8Array &&
    v.lava.length === width * height * 3
  )
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1]
const DY = [0, 1, 1, 1, 0, -1, -1, -1]
/** Half width in cells for a flow strength; the shader mirrors this. */
export const riverHalfWidth = (strength: number) => 0.035 + 0.09 * strength + 0.16 * strength * strength
const OFFSET_LIMIT = 0.32
/** Lake depth (field units) at full scale in the water map. */
export const LAKE_DEPTH = 0.06
/** Valley depth (field units) at full scale in the water map. */
export const VALLEY_DEPTH = 0.05

/**
 * `smooth` is the height (field units) as the shader reconstructs it at texel centres; `filled` has its
 * depressions filled; `outflow` is the rain-weighted runoff each water cell receives from the land draining into it.
 */
type Drainage = {
  rivers: Uint8Array<ArrayBuffer>
  water: Uint8Array<ArrayBuffer>
  shading: Float32Array
  smooth: Float32Array
  /** The depression-filled height lava flows route on (lava.ts). */
  filled: Float32Array
  outflow: Float32Array
}

/** Rivers, lakes and valleys for a field; `shading` is the carved height (field units) at texel centres. */
export function buildDrainage(
  field: Uint8Array,
  biomes: Uint8Array,
  width: number,
  height: number,
  sea: number,
  seed: number,
  valleyStrength = 1,
): Drainage {
  const count = width * height
  // All neighbours here are at most one cell away.
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + (x < 0 ? width - 1 : x === width ? 0 : x)
  const cosLat = new Float32Array(height)
  for (let y = 0; y < height; y++) cosLat[y] = Math.max(0.02, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))

  // 1. Reconstructed height at texel centres; land exactly as the shader decides it there.
  const smooth = new Float32Array(count),
    tmp = new Float32Array(count)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      tmp[y * width + x] = (field[at(x - 1, y) * 4] + 4 * field[(y * width + x) * 4] + field[at(x + 1, y) * 4]) / (6 * 255)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) smooth[y * width + x] = (tmp[at(x, y - 1)] + 4 * tmp[y * width + x] + tmp[at(x, y + 1)]) / 6
  const land = new Uint8Array(count)
  const surface = smooth.slice()
  // Only land needs meanders. Evaluate its noise in longitude order so
  // adjacent cells share the lattice hashes, even on broken coastlines.
  const indices = new Int32Array(width),
    X = new Float64Array(width),
    Y = new Float64Array(width),
    Z = new Float64Array(width),
    noise = new Float64Array(width)
  const { cos, sin } = longitudeTable(width)
  for (let y = 0; y < height; y++) {
    const latitude = ((y + 0.5) / height - 0.5) * Math.PI,
      cy = Math.cos(latitude),
      ny = Math.sin(latitude)
    let n = 0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (smooth[i] <= sea) continue
      land[i] = 1
      indices[n] = i
      X[n] = cy * cos[x]
      Y[n] = ny
      Z[n++] = cy * sin[x]
    }
    if (!n) continue
    fbmRow(noise, X, Y, Z, n, 38, seed ^ 0x51ee7, 3)
    // About two 8-bit steps: enough to meander across terraces, too little to climb a range.
    for (let k = 0; k < n; k++) surface[indices[k]] += (noise[k] - 0.5) * 0.009
  }

  // Reuse the horizontal blur buffer for seeded local bed resistance.
  const resistance = tmp
  for (let i = 0; i < count; i++) resistance[i] = 0.25 + 1.5 * hash(i, 0, 0, seed)

  // 2. Priority flood from coastal water. The pop order is non-decreasing in filled height.
  const filled = new Float32Array(count),
    visited = new Uint8Array(count),
    order = new Int32Array(count)
  let ordered = 0
  const heap = new MinHeap(count)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (land[i]) continue
      filled[i] = surface[i]
      visited[i] = 1
      for (let d = 0; d < 8; d++) {
        const ny = y + DY[d]
        if (ny >= 0 && ny < height && land[at(x + DX[d], ny)]) {
          heap.push(surface[i], i)
          break
        }
      }
    }
  while (heap.size) {
    const i = heap.pop()
    order[ordered++] = i
    const x = i % width,
      y = (i - x) / width
    for (let d = 0; d < 8; d++) {
      const ny = y + DY[d]
      if (ny < 0 || ny >= height) continue
      const j = at(x + DX[d], ny)
      if (visited[j]) continue
      visited[j] = 1
      // A uniform step makes the filled lake bed a regular staircase. Vary
      // the rise by destination only, so the first visit is still optimal.
      filled[j] = Math.max(surface[j], filled[i] + 1e-6 * resistance[j])
      heap.push(filled[j], j)
    }
  }

  // 3. Prefer steep drops through softer beds. Neighbours share the same
  // preference for each receiving cell so streams converge on smooth slopes.
  // Only strictly downhill steps qualify, including on flood-filled flats.
  const diagonal = cosLat.map(c => Math.hypot(c, 1))
  const down = new Int32Array(count).fill(-1),
    code = new Uint8Array(count),
    distance = new Float32Array(count)
  for (let k = 0; k < ordered; k++) {
    const i = order[k]
    if (!land[i]) continue
    const x = i % width,
      y = (i - x) / width
    let best = 0
    for (let d = 0; d < 8; d++) {
      const ny = y + DY[d]
      if (ny < 0 || ny >= height) continue
      const j = at(x + DX[d], ny)
      const drop = filled[i] - filled[j]
      if (drop <= 0) continue
      const run = d & 1 ? diagonal[y] : DX[d] ? cosLat[y] : 1
      const slope = (drop / run) * (1.5 - 0.5 * resistance[j])
      if (slope > best) {
        // A diagonal already crossing this square starts lower (flood order),
        // so we can always drain into that channel instead of crossing it.
        if (d & 1) {
          const a = y * width + (j % width)
          const b = ny * width + x
          if (down[a] === b || down[b] === a) continue
        }
        best = slope
        down[i] = j
        code[i] = d + 1
        distance[i] = run
      }
    }
  }
  // Rain-weighted runoff: wet climates drain much more than dry ones; ice sheets hold their water.
  const flow = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (!land[i]) continue
    const moisture = field[i * 4 + 1] / 255,
      ice = biomes[i * 4 + 3] / 255
    flow[i] = cosLat[(i / width) | 0] * (0.08 + 1.6 * moisture * moisture) * (1 - ice * 0.8)
  }
  const outflow = new Float32Array(count)
  for (let k = ordered - 1; k >= 0; k--) {
    const i = order[k]
    if (down[i] < 0) continue
    flow[down[i]] += flow[i]
    if (!land[down[i]]) outflow[down[i]] += flow[i]
  }

  // 4. Implicit stream-power steps on a copy, downstream first: big rivers cut deep valleys.
  const eroded = surface.slice()
  for (let step = 0; step < 5; step++)
    for (let k = 0; k < ordered; k++) {
      const i = order[k],
        j = down[i]
      if (j < 0) continue
      const f = (0.035 * Math.sqrt(flow[i])) / distance[i]
      eroded[i] = (eroded[i] + f * eroded[j]) / (1 + f)
    }
  const valley = new Float32Array(count)
  for (let i = 0; i < count; i++) if (land[i]) valley[i] = Math.max(0, surface[i] - eroded[i]) * Math.min(1, (smooth[i] - sea) / 0.02)
  const softValley = blur(valley, width, height, 1)
  if (valleyStrength !== 1) for (let i = 0; i < count; i++) softValley[i] *= valleyStrength

  // 5. Rivers above a drainage threshold, with a strength from log flow. Dry
  // ground drains too little to start one; big rivers still cross deserts.
  const MIN_FLOW = 7,
    FULL_FLOW = 2500
  const strength = new Float32Array(count),
    river = new Uint8Array(count)
  for (let i = 0; i < count; i++)
    // Not near the poles, where the grid's cells pinch into slivers.
    if (land[i] && flow[i] >= MIN_FLOW && biomes[i * 4 + 3] < 140 && cosLat[(i / width) | 0] > 0.3) {
      river[i] = 1
      strength[i] = Math.min(1, Math.log(flow[i] / MIN_FLOW) / Math.log(FULL_FLOW / MIN_FLOW))
    }
  // Mouths: the first water cell carries the river on, so its line reaches the coast.
  for (let i = 0; i < count; i++)
    if (river[i] === 1 && down[i] >= 0 && !land[down[i]]) {
      const j = down[i]
      if (!river[j] || strength[j] < strength[i]) strength[j] = strength[i]
      river[j] = 2
    }
  // The flood order is no longer needed. Reuse its buffer for the
  // river cells that move on each smoothing pass (mouths stay fixed).
  const channels = order
  let channelCount = 0
  const upstream = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++) {
    if (river[i] !== 1) continue
    channels[channelCount++] = i
    const j = down[i]
    if (j >= 0 && (upstream[j] < 0 || flow[i] > flow[upstream[j]])) upstream[j] = i
  }
  let offsetX = new Float32Array(count),
    offsetY = new Float32Array(count)
  /** Neighbour j's point relative to cell i, in cells. */
  const relative = (i: number, j: number, ox: Float32Array, oy: Float32Array): [number, number] => {
    const xi = i % width,
      xj = j % width
    let dx = xj - xi
    if (dx > width / 2) dx -= width
    if (dx < -width / 2) dx += width
    return [dx + ox[j], (j - xj) / width - (i - xi) / width + oy[j]]
  }
  let nx = new Float32Array(count),
    ny = new Float32Array(count)
  for (let pass = 0; pass < 6; pass++) {
    for (let k = 0; k < channelCount; k++) {
      const i = channels[k]
      const [ax, ay] = relative(i, down[i], offsetX, offsetY)
      let tx = ax * 0.35,
        ty = ay * 0.35
      const u = upstream[i]
      if (u >= 0) {
        const [bx, by] = relative(i, u, offsetX, offsetY)
        tx = (ax + bx) * 0.5
        ty = (ay + by) * 0.5
      }
      nx[i] = Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, offsetX[i] * 0.4 + tx * 0.6))
      ny[i] = Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, offsetY[i] * 0.4 + ty * 0.6))
    }
    ;[offsetX, nx] = [nx, offsetX]
    ;[offsetY, ny] = [ny, offsetY]
  }

  // Lakes: filled depressions large and deep enough to read, never under ice.
  const lake = new Float32Array(count),
    label = new Uint8Array(count),
    stack: number[] = [],
    candidates: { members: number[]; volume: number }[] = []
  for (let s = 0; s < count; s++) {
    if (label[s] || !land[s] || filled[s] - surface[s] < 0.0015) continue
    const members: number[] = []
    let deepest = 0,
      volume = 0,
      frozen = 0
    stack.push(s)
    label[s] = 1
    while (stack.length) {
      const i = stack.pop()!
      members.push(i)
      deepest = Math.max(deepest, filled[i] - surface[i])
      volume += (filled[i] - surface[i]) * cosLat[(i / width) | 0]
      frozen += biomes[i * 4 + 3]
      const x = i % width,
        y = (i - x) / width
      for (let d = 0; d < 8; d += 2) {
        const ny = y + DY[d]
        if (ny < 0 || ny >= height) continue
        const j = at(x + DX[d], ny)
        if (!label[j] && land[j] && filled[j] - surface[j] >= 0.0015) {
          label[j] = 1
          stack.push(j)
        }
      }
    }
    if (members.length < 16 || members.length > 420 || deepest < 0.01 || frozen / members.length / 255 > 0.4) continue
    candidates.push({ members, volume })
  }
  // A few lakes read as geography; dozens read as holes.
  candidates.sort((a, b) => b.volume - a.volume)
  for (const { members } of candidates.slice(0, 20)) for (const i of members) lake[i] = filled[i] - surface[i]

  // Lakes are flat water at their filled level; elsewhere the valleys are carved in.
  const shading = new Float32Array(count)
  for (let i = 0; i < count; i++) shading[i] = lake[i] > 0 ? filled[i] : smooth[i] - softValley[i]

  // Water influence: moisture corridors along rivers and lakes, sediment off big mouths.
  const wetSource = new Float32Array(count),
    plumeSource = new Float32Array(count),
    coverage = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (river[i]) wetSource[i] = strength[i] ** 1.2
    if (lake[i] > 0) wetSource[i] = Math.max(wetSource[i], 0.6)
    if (river[i] === 2) plumeSource[i] = strength[i] ** 2 * 12
    if (river[i] === 1) coverage[i] = Math.min(1, riverHalfWidth(strength[i]) * 2)
  }
  const wet = blur(wetSource, width, height, 3)
  const plume = blur(plumeSource, width, height, 4)

  const rivers = new Uint8Array(count * 4),
    water = new Uint8Array(count * 4)
  // Mark the 3x3 neighbourhood from each channel and mouth once.
  for (let i = 0; i < count; i++) {
    if (!river[i]) continue
    const x = i % width,
      y = (i - x) / width
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) rivers[at(x + dx, y + dy) * 4] = 32
  }
  for (let i = 0; i < count; i++) {
    const o = i * 4
    rivers[o] |= (river[i] === 1 ? code[i] : 0) | (river[i] ? 16 : 0)
    rivers[o + 1] = river[i] ? Math.max(1, Math.round(strength[i] * 255)) : 0
    rivers[o + 2] = Math.round((offsetX[i] / OFFSET_LIMIT) * 127.5 + 127.5)
    rivers[o + 3] = Math.round((offsetY[i] / OFFSET_LIMIT) * 127.5 + 127.5)
    water[o] = Math.round(Math.min(1, lake[i] / LAKE_DEPTH) * 255)
    water[o + 1] = Math.round(Math.min(1, wet[i] * 2.2 + plume[i]) * 255)
    water[o + 2] = Math.round(Math.min(1, softValley[i] / VALLEY_DEPTH) * 255)
    water[o + 3] = Math.round(coverage[i] * 255)
  }
  return { rivers, water, shading, smooth, filled, outflow }
}

/** Shading heights in planet radii for the horizon bake: water is flat at sea level. */
export function shadingRelief(shading: Float32Array, sea: number) {
  const relief = new Float32Array(shading.length)
  for (let i = 0; i < shading.length; i++) relief[i] = LAND_RELIEF * Math.max(shading[i], sea)
  return relief
}

/**
 * Horizon elevations for light-map rows [first, end) of the two horizon tiles,
 * as RGBA bytes: rows of tile 0 then the same rows of tile 1.
 */
export function bakeHorizonRows(relief: Float32Array, fieldWidth: number, fieldHeight: number, first: number, end: number) {
  const width = LIGHT_WIDTH,
    rows = end - first
  const fw = fieldWidth,
    fh = fieldHeight
  if ((fw & (fw - 1)) !== 0) throw new Error('Horizon bake needs a power-of-two field width')
  const wrap = fw - 1
  // March each direction along a great circle with growing steps; keep the steepest elevation.
  const STEPS = 16,
    FIRST = 0.004,
    LAST = 0.3
  const ratio = Math.pow(LAST / FIRST, 1 / (STEPS - 1))
  const distances = Float64Array.from({ length: STEPS }, (_, j) => FIRST * Math.pow(ratio, j))
  const cosines = distances.map(Math.cos),
    sines = distances.map(Math.sin)
  const out = new Uint8Array(width * rows * 4 * 2)
  const toU = fw / (Math.PI * 2),
    toV = fh / Math.PI
  const dirCos = Array.from({ length: HORIZON_DIRECTIONS }, (_, k) => Math.cos((k * Math.PI * 2) / HORIZON_DIRECTIONS)),
    dirSin = Array.from({ length: HORIZON_DIRECTIONS }, (_, k) => Math.sin((k * Math.PI * 2) / HORIZON_DIRECTIONS))
  // Every longitude follows the same great-circle path, shifted east.
  // March a whole row at each distance, so all samples share two field
  // rows and a latitude fraction. Keep the interpolation order unchanged.
  const columns = Float64Array.from({ length: width }, (_, x) => (x + 0.5) * (fw / width) - 0.5 + fw)
  const base = new Float64Array(width),
    radii = new Float64Array(width),
    best = new Float64Array(width)
  function sampleRow(du: number, v: number, row: Float64Array) {
    const fv = Math.max(0, Math.min(fh - 1, v)),
      y0 = Math.floor(fv),
      ty = fv - y0,
      ya = y0 * fw,
      yb = Math.min(fh - 1, y0 + 1) * fw
    for (let x = 0; x < width; x++) {
      const fu = columns[x] + du,
        x0 = Math.floor(fu),
        tx = fu - x0,
        xa = x0 & wrap,
        xb = (x0 + 1) & wrap
      const top = relief[ya + xa] + (relief[ya + xb] - relief[ya + xa]) * tx
      const bottom = relief[yb + xa] + (relief[yb + xb] - relief[yb + xa]) * tx
      row[x] = 1 + (top + (bottom - top) * ty)
    }
  }
  for (let y = first; y < end; y++) {
    const lat = ((y + 0.5) / LIGHT_TILE_HEIGHT - 0.5) * Math.PI
    const c = Math.cos(lat),
      s = Math.sin(lat)
    sampleRow(0, (y + 0.5) * (fh / LIGHT_TILE_HEIGHT) - 0.5, base)
    for (let k = 0; k < HORIZON_DIRECTIONS; k++) {
      best.fill(-Infinity)
      for (let j = 0; j < STEPS; j++) {
        const target = Math.asin(Math.max(-1, Math.min(1, s * cosines[j] + c * sines[j] * dirSin[k])))
        const du = Math.atan2(sines[j] * dirCos[k], c * cosines[j] - s * sines[j] * dirSin[k]) * toU
        sampleRow(du, (target + Math.PI / 2) * toV - 0.5, radii)
        const cosine = cosines[j],
          sine = sines[j]
        for (let x = 0; x < width; x++) {
          const r = radii[x]
          best[x] = Math.max(best[x], (r * cosine - base[x]) / (r * sine))
        }
      }
      const tile = k < 4 ? 0 : 1
      for (let x = 0; x < width; x++) {
        const encoded = Math.round(Math.min(1, Math.max(0, (Math.atan(best[x]) - HORIZON_MIN) / HORIZON_RANGE)) * 255)
        out[(tile * rows + (y - first)) * width * 4 + x * 4 + (k & 3)] = encoded
      }
    }
  }
  return out
}

/** The relief tile: east/north slope of the shading height and local ruggedness, at light-map size. */
export function reliefTile(shading: Float32Array, fieldWidth: number, fieldHeight: number, sea: number) {
  const width = LIGHT_WIDTH,
    height = LIGHT_TILE_HEIGHT,
    scale = fieldWidth / width
  // Land only: the sea floor does not steer gullies or count as rugged.
  const ground = new Float32Array(shading.length)
  for (let i = 0; i < shading.length; i++) ground[i] = Math.max(shading[i], sea)
  const soft = blur(ground, fieldWidth, fieldHeight, 2)
  // The 9x9 neighbourhood is separable. On each axis combine triples
  // at offsets -1,0,1, then combine those at -3,0,3. Their union covers
  // -4 through 4 exactly, including where longitude wraps or rows clamp.
  const verticalMin = new Float32Array(shading.length),
    rowMax = new Float32Array(shading.length),
    rowMin = new Float32Array(shading.length)
  const hi = new Float32Array(fieldWidth),
    lo = new Float32Array(fieldWidth)
  for (let y = 0; y < fieldHeight; y++) {
    const row = y * fieldWidth
    for (let x = 0; x < fieldWidth; x++) {
      const l = ground[row + (x ? x - 1 : fieldWidth - 1)],
        c = ground[row + x],
        r = ground[row + (x + 1 === fieldWidth ? 0 : x + 1)]
      hi[x] = Math.max(l, c, r)
      lo[x] = Math.min(l, c, r)
    }
    for (let x = 0; x < fieldWidth; x++) {
      const l = x < 3 ? x + fieldWidth - 3 : x - 3,
        r = x + 3 >= fieldWidth ? x + 3 - fieldWidth : x + 3
      rowMax[row + x] = Math.max(hi[l], hi[x], hi[r])
      rowMin[row + x] = Math.min(lo[l], lo[x], lo[r])
    }
  }
  // Reuse the ground and rowMax buffers after their last reads.
  const verticalMax = ground
  for (let y = 0; y < fieldHeight; y++) {
    const a = Math.max(0, y - 1) * fieldWidth,
      b = y * fieldWidth,
      c = Math.min(fieldHeight - 1, y + 1) * fieldWidth
    for (let x = 0; x < fieldWidth; x++) {
      verticalMax[b + x] = Math.max(rowMax[a + x], rowMax[b + x], rowMax[c + x])
      verticalMin[b + x] = Math.min(rowMin[a + x], rowMin[b + x], rowMin[c + x])
    }
  }
  const range = rowMax
  for (let y = 0; y < fieldHeight; y++) {
    const a = Math.max(0, y - 3) * fieldWidth,
      b = y * fieldWidth,
      c = Math.min(fieldHeight - 1, y + 3) * fieldWidth
    for (let x = 0; x < fieldWidth; x++) {
      range[b + x] =
        Math.max(verticalMax[a + x], verticalMax[b + x], verticalMax[c + x]) -
        Math.min(verticalMin[a + x], verticalMin[b + x], verticalMin[c + x])
    }
  }
  const rugged = blur(range, fieldWidth, fieldHeight, 3)
  const out = new Uint8Array(width * height * 4)
  const encode = (g: number) => Math.round(127.5 + 127.5 * Math.sign(g) * Math.sqrt(Math.min(1, Math.abs(g) / SLOPE_RANGE)))
  const at = (x: number, y: number) =>
    soft[Math.max(0, Math.min(fieldHeight - 1, y)) * fieldWidth + (((x % fieldWidth) + fieldWidth) % fieldWidth)]
  for (let y = 0; y < height; y++) {
    const fy = Math.round((y + 0.5) * scale - 0.5),
      lat = ((y + 0.5) / height - 0.5) * Math.PI
    const cos = Math.max(0.05, Math.cos(lat))
    for (let x = 0; x < width; x++) {
      const fx = Math.round((x + 0.5) * scale - 0.5),
        o = (y * width + x) * 4
      // Central differences three texels apart, in height per radian of arc.
      const east = (at(fx + 3, fy) - at(fx - 3, fy)) / ((6 * Math.PI * 2 * cos) / fieldWidth)
      const north = (at(fx, fy + 3) - at(fx, fy - 3)) / ((6 * Math.PI) / fieldHeight)
      out[o] = encode(east)
      out[o + 1] = encode(north)
      out[o + 2] = Math.round(Math.min(1, rugged[fy * fieldWidth + fx] / 0.25) * 255)
      out[o + 3] = 255
    }
  }
  return out
}

/** Joins horizon bands, the relief tile and the sea-glow tile into the light map. */
export function assembleLight(bands: { first: number; end: number; rows: Uint8Array }[], relief: Uint8Array, glow: Uint8Array) {
  const width = LIGHT_WIDTH,
    tile = LIGHT_TILE_HEIGHT * width * 4,
    light = new Uint8Array(tile * LIGHT_TILES)
  for (const { first, end, rows } of bands) {
    const size = (end - first) * width * 4
    light.set(rows.subarray(0, size), first * width * 4)
    light.set(rows.subarray(size, size * 2), tile + first * width * 4)
  }
  light.set(relief, tile * 2)
  light.set(glow, tile * 3)
  return light
}

/** Every land map on one thread; the worker splits the horizon bake across helpers instead. */
export function buildLandMaps(
  field: Uint8Array,
  biomes: Uint8Array,
  weights: Uint8Array,
  width: number,
  height: number,
  sea: number,
  seed: number,
  valleyStrength = 1,
) {
  const { rivers, water, shading, smooth, filled, outflow } = buildDrainage(field, biomes, width, height, sea, seed, valleyStrength)
  const lights = buildSettlements({ field, biomes, weights, rivers, smooth, width, height, sea, seed }).map
  const lava = buildLava({ field, biomes, smooth, filled, width, height, sea, seed }).map
  const glow = buildSeaGlow({ smooth, outflow, width, height, sea, seed, tileWidth: LIGHT_WIDTH, tileHeight: LIGHT_TILE_HEIGHT })
  const rows = bakeHorizonRows(shadingRelief(shading, sea), width, height, 0, LIGHT_TILE_HEIGHT)
  const light = assembleLight([{ first: 0, end: LIGHT_TILE_HEIGHT, rows }], reliefTile(shading, width, height, sea), glow)
  return { version: LAND_MAPS_VERSION, rivers, water, light, lights, lava } satisfies LandMaps
}
