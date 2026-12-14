import { fbm } from '../generator/noise.js'
import { blur, MinHeap } from './grid.js'
import { NIGHT_PERIOD_SECONDS } from './nightPeriod.js'

/*
 * Lava as one volcanic system, baked once from a solid world's canonical
 * field and drainage in the surface worker, beside the settlement map.
 * Presentation only: nothing here changes height, land/water or biomes.
 *
 * 1. Sources: a seeded handful of vents on high ground and mountain belts,
 *    and a few fissure rifts traced as long bent arcs along the belts.
 * 2. Hot provinces spread from the active sources and a seeded province
 *    field. Molten seas flood the basins of the hot provinces, lower ground
 *    first, the way plains flood a moon's lowlands; every world gets a
 *    sensible share of its dry land, never most of it.
 * 3. Flow: Monte Carlo steepest descent on the depression-filled height, each
 *    path on its own small random perturbation of it (DOWNFLOW, Favalli et al.
 *    2005), so flows follow valleys, braid on flats and rejoin. A flow ends at
 *    its length, at the shore, in a sea it feeds, or in a hollow it fills as a
 *    lake. Older eruptions take wider paths and leave cooled basalt fields.
 * 4. Seas, lakes and summit craters are one kind of pool: a crust over melt.
 *    A sea's heat is hottest where flows pour in and melt wells up and cools
 *    with distance inside the sea; unfed seas are old and crusted over.
 * 5. Bake into one RGBA8 texture, half the field's width:
 *    - area tile (top, half the field's resolution, filtered and mipmapped):
 *      R signed distance to a pool's shore (0.5 on the shore, more inside),
 *      G cooled basalt cover, B the channels' mean light, A heat (of the pool,
 *      or of the province around it);
 *    - line tile (below, field resolution, texel fetch, two cells per texel in
 *      RG and BA): heat (4 bits), the step downstream (3 bits), half width
 *      (3 bits) and the centreline point in the cell (3 bits each).
 */

/** Signed distance to a pool's shore at full scale in the area tile's R channel, in area texels. */
const LAVA_POOL_REACH = 4
/** Mean channel light at full scale in the area tile's B channel. */
const LAVA_MEAN_SCALE = 0.5
/** Centreline points stay this far (in cells) from a cell's centre. */
const LAVA_OFFSET = 0.42
/** Crust rafts on the rivers: their frequency (per radian), how far they drift per cycle (in their own size) and cycles per wrap of shared time. */
const RAFT_FREQUENCY = 360,
  RAFT_STEP = 0.5,
  RAFT_CYCLES = 75
/** Share of dry land the seas cover: at least, and at most. */
const LAVA_SEA_SHARE = [0.015, 0.045] as const

/** Light a channel gives off at a heat in [0, 1], relative to a white-hot vent; the shader mirrors it. */
const lavaIntensity = (heat: number) => 0.06 + 1.5 * heat * heat * heat
/** Share of a channel of a heat roofed over by crust, where only skylights glow; the shader mirrors it. */
const lavaRoofed = (heat: number) => 0.38 * (1 - smoothstep(0.5, 0.8, heat))
/** Mean light across a channel of a heat, with its crust rafts, crusted banks and roofs (lavaSurface in the shader). */
function lavaChannelMean(heat: number) {
  return lavaIntensity(heat * 0.95) * 0.7 * (1 - lavaRoofed(heat))
}

export type LavaInput = {
  field: Uint8Array
  biomes: Uint8Array
  /** Height as the shader reconstructs it at texel centres, and its depression-filled surface (landMaps.ts). */
  smooth: Float32Array
  filled: Float32Array
  width: number
  height: number
  sea: number
  seed: number
}

function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** A stable value in [0, 1) for a cell and a path. */
function hash(i: number, salt: number) {
  let h = Math.imul(i ^ Math.imul(salt, 0x9e3779b1), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1]
const DY = [0, 1, 1, 1, 0, -1, -1, -1]
type Vec = [number, number, number]
/** heat sets where a flow's lava arrives (the layout); vigour how hot it runs now, so some flows are fierce and most are waning. */
type Source = { x: number; y: number; length: number; heat: number; vigour: number; paths: number; perturb: number; active: boolean }
/** A polyline in field texels, unwrapped in x, with heat per point. */
type Line = { points: [number, number][]; heat: number[]; half: number[]; vigour: number }

/**
 * Vents, rifts and seas each consume only a prefix, whose length depends
 * on spacing or area. Partition by score and sort only the buckets reached.
 * Stable sorting within each bucket preserves cell order for ties.
 */
function rankedCells(cells: number[], score: Float32Array) {
  const buckets: number[][] = []
  let low = Infinity,
    high = -Infinity
  for (const i of cells) {
    low = Math.min(low, score[i])
    high = Math.max(high, score[i])
  }
  const scale = high === low ? 0 : 255 / (high - low)
  for (const i of cells) {
    const bin = Math.floor((high - score[i]) * scale)
    ;(buckets[bin] ??= []).push(i)
  }
  return {
    *[Symbol.iterator]() {
      for (const bucket of buckets) {
        if (bucket) yield* bucket.sort((a, b) => score[b] - score[a])
      }
    },
  }
}

export function buildLava({ field, biomes, smooth, filled, width, height, sea, seed }: LavaInput) {
  const count = width * height
  const rand = random(seed ^ 0x1a7a)
  const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(Math.PI * 2 * rand())
  const wrapX = (x: number) => ((x % width) + width) % width
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + wrapX(x)
  const cosLat = new Float32Array(height)
  for (let y = 0; y < height; y++) cosLat[y] = Math.max(0.02, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))
  const diagonal = Float64Array.from(cosLat, c => Math.hypot(c, 1))
  const stepLength = (y: number, d: number) => (d & 1 ? diagonal[y] : DX[d] ? cosLat[y] : 1)
  const direction = (x: number, y: number): Vec => {
    const lat = ((y + 0.5) / height - 0.5) * Math.PI,
      lon = ((x + 0.5) / width - 0.5) * Math.PI * 2
    return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
  }
  const texelsPerRadian = height / Math.PI
  const distance = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * texelsPerRadian
  const land = new Uint8Array(count)
  for (let i = 0; i < count; i++) land[i] = smooth[i] > sea + 0.002 && biomes[i * 4 + 3] < 140 ? 1 : 0
  /** Mountain belts: the field's ridge channel holds 0.5 off the belts. */
  const ridge = (i: number) => Math.max(0, field[i * 4 + 2] / 255 - 0.5) * 2

  // 1. Vents: weighted sampling on high ground and belts, in volcanic provinces, spaced apart.
  let landArea = 0
  const key = new Float32Array(count),
    sites: number[] = []
  for (let y = 0; y < height; y++) {
    if (cosLat[y] < 0.3) continue
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!land[i]) continue
      landArea += cosLat[y]
      if ((x & 1) | (y & 1)) continue
      const altitude = (smooth[i] - sea) / (1 - sea)
      const province = fbm(direction(x, y), 2.5, seed ^ 0x7015a, 2)
      const weight = (0.05 + Math.min(1, altitude * 3) + ridge(i) * 1.5) * (0.2 + 1.6 * Math.max(0, province - 0.35))
      key[i] = Math.pow(rand(), 1 / weight)
      if (key[i] > 0) sites.push(i)
    }
  }
  const order = rankedCells(sites, key)
  const ventCount = Math.max(5, Math.min(26, Math.round(landArea / 9000 + rand() * 3)))
  const placed: Vec[] = []
  const sources: Source[] = []
  for (const i of order) {
    if (sources.length >= ventCount) break
    const x = i % width,
      y = (i - x) / width,
      v = direction(x, y)
    if (placed.some(other => distance(v, other) < 30)) continue
    placed.push(v)
    const active = sources.length === 0 || rand() < 0.8
    // The strongest vent erupts fiercely; the rest range from lively to waning.
    const vigour = sources.length === 0 ? 1 : 0.4 + 0.6 * Math.pow(hash(i, seed ^ 0xb16), 1.2)
    sources.push({
      x,
      y,
      length: Math.max(50, Math.min(300, 140 * Math.exp(normal() * 0.45))),
      heat: 1,
      vigour,
      paths: 32,
      perturb: 0.003,
      active,
    })
  }
  const vents = sources.slice()

  // Rifts: long bent arcs along the belts' contours, started on belts away from the vents.
  const rifts: Line[] = []
  const soft = blur(smooth, width, height, 3)
  const riftCount = 1 + Math.floor(rand() * 3) + Math.min(6, Math.floor(landArea / 45000))
  for (const i of order) {
    if (rifts.length >= riftCount) break
    const x = i % width,
      y = (i - x) / width,
      v = direction(x, y)
    if (ridge(i) < 0.15 || placed.some(other => distance(v, other) < 30)) continue
    // Trace both ways from the start, turning steadily (a bent arc) and leaning along the contour.
    const bend = (rand() < 0.5 ? -1 : 1) * (0.008 + rand() * 0.016)
    const total = 60 + rand() * 80
    const contour = (px: number, py: number): [number, number] => {
      const cx = Math.floor(px),
        cy = Math.max(1, Math.min(height - 2, Math.floor(py))),
        c = cosLat[cy]
      const gx = (soft[at(cx + 2, cy)] - soft[at(cx - 2, cy)]) / (4 * c),
        gy = (soft[at(cx, cy + 2)] - soft[at(cx, cy - 2)]) / 4
      const g = Math.hypot(gx, gy)
      return g > 1e-6 ? [-gy / g, gx / g] : [0, 0]
    }
    let [dx, dy] = contour(x + 0.5, y + 0.5)
    if (dx === 0 && dy === 0) {
      const a = rand() * Math.PI * 2
      dx = Math.cos(a)
      dy = Math.sin(a)
    }
    const halves: [number, number][][] = []
    for (const sign of [1, -1]) {
      let px = x + 0.5,
        py = y + 0.5,
        hx = dx * sign,
        hy = dy * sign
      const points: [number, number][] = []
      for (let s = 0; s < total / 2; s += 1) {
        const [cx, cy] = contour(px, py)
        const along = cx * hx + cy * hy >= 0 ? 1 : -1
        // Steady bend, a slow wobble, and a weak pull along the belt.
        const turn = bend * sign + (fbm(direction(px, py), 9, seed ^ 0x2f1, 2) - 0.5) * 0.18
        let nx = hx * Math.cos(turn) - hy * Math.sin(turn),
          ny = hx * Math.sin(turn) + hy * Math.cos(turn)
        nx += cx * along * 0.06
        ny += cy * along * 0.06
        const l = Math.hypot(nx, ny)
        hx = nx / l
        hy = ny / l
        px += hx / cosLat[Math.max(0, Math.min(height - 1, Math.floor(py)))]
        py += hy
        if (py < 2 || py > height - 2) break
        if (!land[at(Math.floor(px), Math.floor(py))]) break
        points.push([px, py])
      }
      halves.push(points)
    }
    const points = [...halves[1].reverse(), [x + 0.5, y + 0.5] as [number, number], ...halves[0]]
    if (points.length < 12) continue
    for (let k = 1; k < points.length; k++) points[k][0] = unwrap(points[k][0], points[k - 1][0], width)
    const n = points.length
    // Hottest in the middle of the fissure, fading toward its tips.
    const heat = points.map((_, k) => 0.8 * (1 - 0.6 * Math.pow(Math.abs((k / (n - 1)) * 2 - 1), 2)))
    const vigour = 0.55 + 0.45 * hash(i, seed ^ 0x2f2)
    rifts.push({ points, heat, half: heat.map(h => 0.12 + 0.32 * h), vigour })
    placed.push(v)
    // Flows pour from along the fissure, down both flanks.
    for (let k = 2; k < n - 2; k += 3)
      sources.push({
        x: wrapX(Math.floor(points[k][0])),
        y: Math.floor(points[k][1]),
        length: 16 + rand() * 30,
        heat: heat[k],
        vigour,
        paths: 8,
        perturb: 0.004,
        active: true,
      })
  }

  // 2. Hot provinces and seas, on the area grid (half the field's resolution).
  const aw = width >> 1,
    ah = height >> 1,
    areaCount = aw * ah
  const areaOf = (i: number) => {
    const x = i % width
    return (((i - x) / width) >> 1) * aw + (x >> 1)
  }
  const areaCos = new Float32Array(ah)
  for (let y = 0; y < ah; y++) areaCos[y] = Math.max(0.02, Math.cos(((y + 0.5) / ah - 0.5) * Math.PI))
  const low = new Float32Array(areaCount),
    dry = new Uint8Array(areaCount)
  for (let ay = 0; ay < ah; ay++)
    for (let ax = 0; ax < aw; ax++) {
      const i = ay * 2 * width + ax * 2
      low[ay * aw + ax] = (smooth[i] + smooth[i + 1] + smooth[i + width] + smooth[i + width + 1]) / 4
      dry[ay * aw + ax] = land[i] & land[i + 1] & land[i + width] & land[i + width + 1]
    }
  // Provinces are hot near active vents and rifts, and where the seeded province field is strong.
  const sourcesGrid = new Float32Array(areaCount)
  for (const vent of vents) sourcesGrid[areaOf(vent.y * width + vent.x)] += vent.active ? 1 : 0.35
  for (const rift of rifts)
    for (let k = 0; k < rift.points.length; k += 4)
      sourcesGrid[areaOf(at(Math.floor(rift.points[k][0]), Math.floor(rift.points[k][1])))] += 0.3 * rift.heat[k]
  const REACH = 10,
    near = blur(sourcesGrid, aw, ah, REACH)
  const provinceHeat = new Float32Array(areaCount)
  for (let ay = 0; ay < ah; ay++)
    for (let ax = 0; ax < aw; ax++) {
      const a = ay * aw + ax
      if (!dry[a]) continue
      const province = fbm(direction(ax * 2 + 0.5, ay * 2 + 0.5), 2.5, seed ^ 0x7015a, 2)
      provinceHeat[a] = Math.min(1, near[a] * (2 * REACH + 1) ** 2 * 0.9 + Math.max(0, province - 0.45) * 2)
    }
  // Flows: perturbed steepest descent from every source. Active and old eruptions accumulate
  // apart; a first scouting pass of the active flows tells the seas where lava arrives.
  const seaOf = new Int32Array(areaCount).fill(-1),
    seas: { cells: number[]; inflow: number; heat: number }[] = [],
    reach = new Float32Array(areaCount)
  const hits = new Float32Array(count),
    old = new Float32Array(count),
    heat = new Float32Array(count),
    lakeSeed = new Float32Array(count),
    inflowAt = new Float32Array(areaCount)
  const edges = new Map<number, number>()
  const stamp = new Int32Array(count)
  let pathId = 0
  const run = (source: Source, length: number, perturb: number, record: boolean, scout = false) => {
    const id = ++pathId,
      salt = seed ^ Math.imul(id, 0x632be5ab)
    let i = at(source.x, source.y),
      travelled = 0
    const limit = length * (0.55 + 0.45 * rand())
    // Shallow hollows are crossed along the filled surface toward their outlet, unperturbed.
    const level = (j: number) => filled[j] + (filled[j] - smooth[j] > 0.004 ? 0 : (hash(j, salt) - 0.5) * perturb)
    while (true) {
      if (travelled >= limit) {
        // A flow that runs out inside a hollow pools there.
        if (record && !scout && filled[i] - smooth[i] > 0.004) lakeSeed[i] += 0.25 / source.paths
        break
      }
      stamp[i] = id
      const t = travelled / length
      if (scout) reach[areaOf(i)] += (source.heat * (0.3 + t)) / source.paths
      else if (record) {
        hits[i] += 1 / source.paths
        // Channels run white-hot at a fierce vent, yellow near it, orange along their run and dull red at the front.
        const cooling = (0.4 + 0.6 * Math.exp(-1.8 * t)) * Math.max(0, 1 - t * t * t)
        heat[i] = Math.max(heat[i], source.heat * (0.55 + 0.45 * source.vigour) * cooling)
      } else old[i] += 1 / source.paths
      // A flow that reaches a sea pours into it and feeds it.
      const into = seaOf[areaOf(i)]
      if (into >= 0) {
        if (record) seas[into].inflow += (source.heat * Math.max(0.3, 1 - t)) / source.paths
        // Where it pours in, and how hot: the sea's crust opens there.
        if (record && !scout) inflowAt[areaOf(i)] += (source.heat * source.vigour * Math.max(0.2, 1 - t)) / source.paths
        break
      }
      const x = i % width,
        y = (i - x) / width
      let best = -1,
        bestSlope = Infinity,
        bestRun = 1,
        bestCode = 0
      const here = level(i)
      for (let d = 0; d < 8; d++) {
        const ny = y + DY[d]
        if (ny < 1 || ny >= height - 1) continue
        const j = ny * width + wrapX(x + DX[d])
        if (stamp[j] === id) continue
        const step = stepLength(y, d)
        const slope = (level(j) - here) / step
        if (slope < bestSlope) {
          bestSlope = slope
          best = j
          bestRun = step
          bestCode = d
        }
      }
      if (best < 0 || bestSlope * bestRun > perturb * 0.5) {
        // Boxed in by its own wandering on a plain: strict descent on the filled
        // surface, which always reaches the sea and cannot loop.
        best = -1
        for (let d = 0; d < 8; d++) {
          const ny = y + DY[d]
          if (ny < 1 || ny >= height - 1) continue
          const j = ny * width + wrapX(x + DX[d])
          if (filled[j] < filled[i] && (best < 0 || filled[j] < filled[best])) {
            best = j
            bestCode = d
            bestRun = stepLength(y, d)
          }
        }
        if (best < 0) break
      }
      if (record && !scout) edges.set(i * 8 + bestCode, (edges.get(i * 8 + bestCode) ?? 0) + 1)
      // Filling a hollow on the way costs a flow some of its length.
      travelled += bestRun * (filled[best] - smooth[best] > 0.004 ? 2.5 : 1)
      i = best
      // The tar shore ends a flow; a depression fills with it.
      if (!land[i]) break
      // Lava crossing a hollow pools in it on the way through.
      if (record && !scout && filled[i] - smooth[i] > 0.006) lakeSeed[i] += Math.max(0, 1 - travelled / length) / source.paths
    }
  }
  for (const source of sources)
    if (source.active) for (let k = 0; k < 6; k++) run({ ...source, paths: 6 }, source.length, source.perturb, true, true)
  // Where flows arrive and slow, the ground is hot: seas form there and the flows end in them.
  const arrived = blur(reach, aw, ah, 2)
  for (let a = 0; a < areaCount; a++) if (dry[a]) provinceHeat[a] = Math.min(1, provinceHeat[a] + arrived[a] * 6)
  // Seas flood basins: ground low against the surrounding country, and low overall. Hot
  // provinces flood higher; the shore keeps back from tar and water.
  const regional = blur(low, aw, ah, 6)
  const candidates: number[] = [],
    seaness = new Float32Array(areaCount)
  let dryArea = 0
  for (let ay = 0; ay < ah; ay++)
    for (let ax = 0; ax < aw; ax++) {
      const a = ay * aw + ax
      if (!dry[a]) continue
      dryArea += areaCos[ay]
      if (low[a] < sea + 0.012 || areaCos[ay] < 0.25) continue
      const basin = low[a] - regional[a] + 0.3 * (low[a] - sea)
      // Broad seeded basins flood too, cooler and further from the vents.
      const flooded = fbm(direction(ax * 2 + 0.5, ay * 2 + 0.5), 1.7, seed ^ 0x51ea, 3)
      seaness[a] = -0.08 + 0.11 * Math.max(provinceHeat[a], smoothstep(0.45, 0.7, flooded) * 0.6) - basin
    }
  // Seas are broad: the measure is smoothed, so they flood whole basins rather than every dip.
  const broad = blur(seaness, aw, ah, 2)
  for (let ay = 0; ay < ah; ay++)
    for (let ax = 0; ax < aw; ax++) {
      const a = ay * aw + ax
      if (dry[a] && low[a] >= sea + 0.012 && areaCos[ay] >= 0.25) candidates.push(a)
    }
  const seaMask = new Uint8Array(areaCount)
  let seaArea = 0
  for (const a of rankedCells(candidates, broad)) {
    const enough = seaArea >= LAVA_SEA_SHARE[0] * dryArea
    if ((enough && broad[a] <= 0) || seaArea >= LAVA_SEA_SHARE[1] * dryArea) break
    seaMask[a] = 1
    seaArea += areaCos[Math.floor(a / aw)]
  }
  // Seas are connected basins; a stray texel or two reads as a dot, not a sea.
  for (let s = 0; s < areaCount; s++) {
    if (!seaMask[s] || seaOf[s] >= 0) continue
    const cells = [s]
    seaOf[s] = seas.length
    for (let k = 0; k < cells.length; k++) {
      const a = cells[k],
        ax = a % aw,
        ay = (a - ax) / aw
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const by = ay + dy
        if (by < 0 || by >= ah) continue
        const b = by * aw + ((ax + dx + aw) % aw)
        if (seaMask[b] && seaOf[b] < 0) {
          seaOf[b] = seas.length
          cells.push(b)
        }
      }
    }
    if (cells.length < 16)
      for (const a of cells) {
        seaMask[a] = 0
        seaOf[a] = -2
      }
    else seas.push({ cells, inflow: 0, heat: 0 })
  }
  for (let a = 0; a < areaCount; a++) if (seaOf[a] === -2) seaOf[a] = -1

  for (const source of sources) {
    if (source.active) for (let k = 0; k < source.paths; k++) run(source, source.length, source.perturb, true)
    // Older eruptions spread wider and farther; dormant vents have only these.
    const oldPaths = source.paths === 8 ? 4 : 20
    for (let k = 0; k < oldPaths; k++) run({ ...source, paths: oldPaths }, source.length * 1.6, source.perturb * 3, false)
  }
  // Fed seas spread over the basin they fill, lowest ground first, in proportion to what pours in.
  const floodable = (a: number) => dry[a] && !seaMask[a] && low[a] >= sea + 0.025 && areaCos[Math.floor(a / aw)] >= 0.25
  const flood = new MinHeap(areaCount)
  seas.forEach((s, index) => {
    let budget = Math.round(Math.min(1.5, s.inflow) * 90)
    if (!budget) return
    flood.size = 0
    const queued = new Set<number>()
    const edge = (a: number) => {
      const ax = a % aw,
        ay = (a - ax) / aw
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const by = ay + dy
        if (by < 0 || by >= ah) continue
        const b = by * aw + ((ax + dx + aw) % aw)
        if (floodable(b) && !queued.has(b)) {
          queued.add(b)
          flood.push(low[b], b)
        }
      }
    }
    s.cells.forEach(edge)
    while (flood.size && budget-- > 0) {
      const a = flood.pop()
      if (!floodable(a)) continue
      seaMask[a] = 1
      seaOf[a] = index
      s.cells.push(a)
      edge(a)
    }
  })

  // 3. Pools. Lakes: each fed hollow fills from its lowest ground, in proportion to what reached it.
  const poolHeat = new Float32Array(areaCount),
    pool = new Uint8Array(areaCount)
  // A sea's crust is hottest where flows pour in and where melt wells up, and cools with the
  // distance travelled inside the sea from them; unfed seas are old and mostly crusted over.
  const spread = new MinHeap(areaCount * 4),
    warmest = new Float32Array(areaCount)
  seas.forEach((s, index) => {
    let fed = 0,
      province = 0
    for (const a of s.cells) {
      fed += inflowAt[a]
      province += provinceHeat[a]
    }
    province /= s.cells.length
    const age = hash(index, seed ^ 0x5ea),
      fierce = Math.min(1, fed * 1.2),
      lively = Math.min(1, fierce + province * 0.5) * (1 - 0.55 * age)
    s.heat = lively
    // Away from every source the crust has its own slow warmth.
    const base = 0.06 + 0.23 * fierce + 0.12 * province * (1 - age)
    spread.size = 0
    const heatOf = (a: number, h: number) => {
      if (h > warmest[a]) {
        warmest[a] = h
        spread.push(-h, a)
      }
    }
    for (const a of s.cells) if (inflowAt[a] > 0.01) heatOf(a, Math.min(1, 0.6 + inflowAt[a] * 3))
    // Upwellings: more in lively and large seas; an old sea keeps at most a weak one.
    const wells = Math.floor(lively * (1.5 + s.cells.length / 300) + hash(index, seed ^ 0x3e11))
    for (let k = 0; k < wells; k++) {
      const a = s.cells[Math.floor(hash(index * 31 + k, seed ^ 0x3e12) * s.cells.length)]
      heatOf(a, 0.45 + 0.55 * lively * (0.6 + 0.4 * hash(index * 31 + k, seed ^ 0x3e13)))
    }
    if (!wells && age < 0.6) heatOf(s.cells[Math.floor(hash(index, seed ^ 0x3e14) * s.cells.length)], 0.32)
    // Keep active inlets distinct, with cooler crust between them.
    const reach = 3 + 9 * lively
    while (spread.size) {
      const a = spread.pop(),
        h = warmest[a],
        ax = a % aw,
        ay = (a - ax) / aw
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const by = ay + dy
        if (by < 0 || by >= ah) continue
        const b = by * aw + ((ax + dx + aw) % aw)
        if (seaOf[b] === index) heatOf(b, h * Math.exp(-(dx ? areaCos[ay] : 1) / reach))
      }
    }
    for (const a of s.cells) {
      pool[a] = 1
      poolHeat[a] = base + (1 - base) * warmest[a]
    }
  })
  const lake = new Uint8Array(count)
  const heap = new MinHeap(count),
    inLake = new Uint8Array(count)
  for (let s = 0; s < count; s++) {
    if (lakeSeed[s] <= 0 || inLake[s] || pool[areaOf(s)]) continue
    const budget = Math.round(4 + lakeSeed[s] * 40)
    heap.size = 0
    heap.push(smooth[s], s)
    inLake[s] = 1
    const members: number[] = []
    while (heap.size && members.length < budget) {
      const i = heap.pop()
      if (smooth[i] > filled[i] - 0.002 && members.length > 1) break
      members.push(i)
      const x = i % width,
        y = (i - x) / width
      for (let d = 0; d < 8; d += 2) {
        const ny = y + DY[d]
        if (ny < 1 || ny >= height - 1) continue
        const j = ny * width + wrapX(x + DX[d])
        if (!inLake[j] && land[j]) {
          inLake[j] = 1
          heap.push(smooth[j], j)
        }
      }
    }
    // A pool of a cell or two reads as a stray dot, not a lake.
    if (members.length < 6) continue
    for (const i of members) {
      lake[i] = 1
      poolHeat[areaOf(i)] = Math.max(poolHeat[areaOf(i)], 0.3 + 0.45 * Math.min(1, lakeSeed[s] * 2))
    }
  }
  // A texel holds a lake when most of its cells do.
  for (let a = 0; a < areaCount; a++) {
    if (pool[a]) continue
    const ax = a % aw,
      i = (a - ax) * 4 + ax * 2
    if (lake[i] + lake[i + 1] + lake[i + width] + lake[i + width + 1] >= 2) pool[a] = 1
  }
  // Summit craters: active vents glow, and some hold a small open lava lake.
  const craters: number[] = []
  for (const vent of vents) {
    if (!vent.active) continue
    const a = areaOf(vent.y * width + vent.x)
    if (rand() < 0.55) pool[a] = 1
    poolHeat[a] = Math.max(poolHeat[a], 0.7 + 0.3 * vent.vigour)
    craters.push(a)
  }
  // Signed distance to the shore, in area texels: positive inside a pool.
  const inside = shoreDistance(pool, 1, aw, ah, areaCos),
    outside = shoreDistance(pool, 0, aw, ah, areaCos)

  // 4. Channels: cells enough paths cross, with the most travelled step out of each.
  const channel = new Uint8Array(count),
    next = new Int32Array(count).fill(-1),
    previous = new Int32Array(count).fill(-1),
    nextCount = new Float32Array(count)
  const inPool = (i: number) => pool[areaOf(i)] === 1 && seaOf[areaOf(i)] < 0
  // Weak side strokes beside a strong channel are dropped; braids of comparable strength stay.
  const strongest = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (hits[i] < 0.06) continue
    const x = i % width,
      y = (i - x) / width
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) strongest[i] = Math.max(strongest[i], hits[at(x + dx, y + dy)])
  }
  // Channels run on into a sea's edge, so they pour into it; lakes swallow them.
  for (let i = 0; i < count; i++) if (hits[i] >= Math.max(0.06, strongest[i] * 0.3) && land[i] && !inPool(i)) channel[i] = 1
  // Bridge short gaps: a channel whose most travelled step leaves the channels rejoins one within a few steps.
  const anyNext = new Int32Array(count).fill(-1),
    anyCount = new Float32Array(count)
  for (const [code, n] of edges) {
    const i = code >> 3,
      d = code & 7,
      x = i % width,
      y = (i - x) / width
    if (n > anyCount[i]) {
      anyCount[i] = n
      anyNext[i] = at(x + DX[d], y + DY[d])
    }
  }
  for (let i = 0; i < count; i++) {
    if (!channel[i] || anyNext[i] < 0 || channel[anyNext[i]]) continue
    const bridge: number[] = []
    for (let j = anyNext[i]; j >= 0 && bridge.length < 5 && land[j] && !inPool(j); j = anyNext[j]) {
      if (channel[j]) {
        for (const k of bridge) channel[k] = 1
        break
      }
      bridge.push(j)
    }
  }
  // Stray fragments read as scratches, not flows: a channel is a run of several cells.
  const visited = new Uint8Array(count)
  for (let start = 0; start < count; start++) {
    if (!channel[start] || visited[start]) continue
    const piece = [start]
    visited[start] = 1
    for (let k = 0; k < piece.length; k++) {
      const x = piece[k] % width,
        y = (piece[k] - x) / width
      for (let d = 0; d < 8; d++) {
        const j = at(x + DX[d], y + DY[d])
        if (channel[j] && !visited[j]) {
          visited[j] = 1
          piece.push(j)
        }
      }
    }
    if (piece.length < 8) for (const i of piece) channel[i] = 0
  }
  for (const [code, n] of edges) {
    const i = code >> 3,
      d = code & 7
    if (!channel[i]) continue
    const x = i % width,
      y = (i - x) / width,
      j = at(x + DX[d], y + DY[d])
    // Steps that stay on a channel win, so chains do not break where braids part.
    const score = n + (channel[j] ? 1000 : 0)
    if (score > nextCount[i]) {
      nextCount[i] = score
      next[i] = j
    }
  }
  for (let i = 0; i < count; i++) {
    const j = next[i]
    if (j >= 0 && channel[j] && (previous[j] < 0 || hits[i] > hits[previous[j]])) previous[j] = i
  }
  // Smoothed centreline points, as the rivers have, so channels are curves rather than grid steps.
  const relative = (i: number, j: number, ox: Float32Array, oy: Float32Array): [number, number] => {
    const xi = i % width,
      xj = j % width
    let dx = xj - xi
    if (dx > width / 2) dx -= width
    if (dx < -width / 2) dx += width
    return [dx + ox[j], (j - xj) / width - (i - xi) / width + oy[j]]
  }
  const interior: number[] = []
  let offsetX = new Float32Array(count),
    offsetY = new Float32Array(count)
  for (let i = 0; i < count; i++)
    if (channel[i]) {
      offsetX[i] = (hash(i, seed ^ 0x77) - 0.5) * 0.5
      offsetY[i] = (hash(i, seed ^ 0x78) - 0.5) * 0.5
      if (next[i] >= 0 && previous[i] >= 0) interior.push(i)
    }
  // Both buffers retain the same seeded endpoints. Only interior points move.
  let nx = offsetX.slice(),
    ny = offsetY.slice()
  for (let pass = 0; pass < 5; pass++) {
    for (const i of interior) {
      const [ax, ay] = relative(i, next[i], offsetX, offsetY),
        [bx, by] = relative(i, previous[i], offsetX, offsetY)
      nx[i] = Math.max(-LAVA_OFFSET, Math.min(LAVA_OFFSET, offsetX[i] * 0.4 + (ax + bx) * 0.3))
      ny[i] = Math.max(-LAVA_OFFSET, Math.min(LAVA_OFFSET, offsetY[i] * 0.4 + (ay + by) * 0.3))
    }
    ;[offsetX, nx] = [nx, offsetX]
    ;[offsetY, ny] = [ny, offsetY]
  }
  // Width grows with the share of the flow a channel carries: trunks are wide, braids and fronts narrow.
  const halfWidth = (i: number) => 0.2 + 0.42 * Math.sqrt(Math.min(1, hits[i] * 2))
  // Drawn cells: channels, then the rifts over them, each with a point and a step downstream.
  const drawn = new Uint8Array(count),
    drawnHeat = new Float32Array(count),
    drawnHalf = new Float32Array(count),
    drawnNext = new Int32Array(count).fill(-1)
  for (let i = 0; i < count; i++)
    if (channel[i]) {
      drawn[i] = 1
      drawnHeat[i] = heat[i]
      drawnHalf[i] = halfWidth(i)
      drawnNext[i] = next[i]
    }
  for (const { points, heat: heats, half, vigour } of rifts) {
    // Every cell the arc crosses, in order, holds the arc's point there.
    let previousCell = -1
    for (let k = 1; k < points.length; k++) {
      const [ax, ay] = points[k - 1],
        [bx, by] = points[k]
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 3))
      for (let s = 0; s < steps; s++) {
        const t = s / steps,
          px = ax + (bx - ax) * t,
          py = ay + (by - ay) * t
        const cx = Math.floor(px),
          cy = Math.floor(py),
          i = at(cx, cy)
        if (i === previousCell) continue
        drawn[i] = 1
        drawnHeat[i] = (heats[k - 1] + (heats[k] - heats[k - 1]) * t) * (0.6 + 0.4 * vigour)
        drawnHalf[i] = half[k - 1] + (half[k] - half[k - 1]) * t
        offsetX[i] = Math.max(-LAVA_OFFSET, Math.min(LAVA_OFFSET, px - cx - 0.5))
        offsetY[i] = Math.max(-LAVA_OFFSET, Math.min(LAVA_OFFSET, py - cy - 0.5))
        drawnNext[i] = -1
        if (previousCell >= 0) drawnNext[previousCell] = i
        previousCell = i
      }
    }
  }

  // 5. Bake. The line tile: two bytes per cell, as the shader decodes them.
  const out = new Uint8Array(aw * (ah + height) * 4)
  const mean = new Float32Array(count)
  const quantise = (value: number) => Math.round((Math.max(-1, Math.min(1, value / LAVA_OFFSET)) * 0.5 + 0.5) * 7)
  let channels = 0
  for (let i = 0; i < count; i++) {
    if (!drawn[i]) continue
    channels++
    const x = i % width,
      y = (i - x) / width
    let code = 0
    const j = drawnNext[i]
    // Without a step downstream a cell tapers off toward its lowest neighbour.
    if (j >= 0) {
      const jx = j % width,
        jy = (j - jx) / width
      let dx = jx - x
      if (dx > width / 2) dx -= width
      if (dx < -width / 2) dx += width
      code = Math.max(
        0,
        DX.findIndex((value, k) => value === dx && DY[k] === jy - y),
      )
      // Mean light: the segment's area times its mean light, laid down in half-texel steps.
      const ax = x + 0.5 + offsetX[i],
        ay = y + 0.5 + offsetY[i]
      const bx = ax + dx + (drawn[j] ? offsetX[j] : 0) - offsetX[i],
        by = ay + (jy - y) + (drawn[j] ? offsetY[j] : 0) - offsetY[i]
      const hb = drawn[j] ? drawnHeat[j] : drawnHeat[i] * 0.6,
        wb = drawn[j] ? drawnHalf[j] : drawnHalf[i] * 0.5
      const length = Math.hypot((bx - ax) * cosLat[y], by - ay),
        steps = Math.max(1, Math.ceil(length * 2))
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps,
          h = drawnHeat[i] + (hb - drawnHeat[i]) * t,
          w = drawnHalf[i] + (wb - drawnHalf[i]) * t
        mean[at(Math.floor(ax + (bx - ax) * t), Math.floor(ay + (by - ay) * t))] += (length / steps) * 2 * w * lavaChannelMean(h)
      }
    } else {
      let lowest = Infinity
      for (let d = 0; d < 8; d++) {
        const k = at(x + DX[d], y + DY[d])
        if (smooth[k] < lowest) {
          lowest = smooth[k]
          code = d
        }
      }
    }
    // Eight stored half widths, 0.1 + 0.075 × code field texels; the shader decodes the same.
    const widthCode = Math.max(0, Math.min(7, Math.round((drawnHalf[i] - 0.1) / 0.075)))
    const o = ((ah + y) * aw + (x >> 1)) * 4 + (x & 1) * 2
    out[o] = (Math.max(1, Math.min(15, Math.round(drawnHeat[i] * 15))) << 4) | (code << 1) | (widthCode >> 2)
    out[o + 1] = ((widthCode & 3) << 6) | (quantise(offsetX[i]) << 3) | quantise(offsetY[i])
  }
  // The area tile. Cooled flows: older eruptions' fields, the active channels' levees and a
  // basalt apron round the pools.
  const crust = new Float32Array(areaCount),
    light = new Float32Array(areaCount),
    warmth = new Float32Array(areaCount)
  for (let i = 0; i < count; i++) {
    const a = areaOf(i)
    crust[a] += land[i] ? Math.min(1, old[i] * 3 + hits[i] * 4) / 4 : 0
    light[a] += mean[i] / 4
  }
  for (let a = 0; a < areaCount; a++) {
    // Heat: a pool's own, or the province's around it, so halos take the colour of what lights them.
    warmth[a] = pool[a] ? poolHeat[a] : provinceHeat[a] * 0.5
  }
  const cooled = blur(crust, aw, ah, 1),
    heatArea = blur(warmth, aw, ah, 1)
  // Round a vent the ground is as hot as its crater, so the filtered heat peaks there.
  for (const a of craters) {
    const ax = a % aw,
      ay = (a - ax) / aw
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const b = Math.max(0, Math.min(ah - 1, ay + dy)) * aw + ((ax + dx + aw) % aw)
        heatArea[b] = Math.max(heatArea[b], poolHeat[a] * 0.85)
      }
  }
  for (let a = 0; a < areaCount; a++) {
    const o = a * 4,
      signed = pool[a] ? inside[a] - 0.5 : 0.5 - outside[a]
    out[o] = Math.round((0.5 + 0.5 * Math.max(-1, Math.min(1, signed / LAVA_POOL_REACH))) * 255)
    out[o + 1] = dry[a] || pool[a] ? Math.round(Math.min(1, cooled[a] * 1.3) * 255) : 0
    out[o + 2] = Math.round(Math.min(1, light[a] / LAVA_MEAN_SCALE) * 255)
    out[o + 3] = Math.round(Math.min(1, pool[a] ? poolHeat[a] : heatArea[a]) * 255)
  }
  let pooled = 0
  for (let a = 0; a < areaCount; a++) pooled += pool[a] ? areaCos[Math.floor(a / aw)] : 0
  return {
    map: out,
    vents: vents.length,
    rifts: rifts.length,
    channels,
    seas: seas.length,
    /** The share of dry land under seas, lakes and craters. */
    pooled: pooled / Math.max(1, dryArea),
  }
}

/** Chamfer distance, in area texels along the surface, from each texel of `kind` to the nearest texel of the other kind. */
function shoreDistance(mask: Uint8Array, kind: number, width: number, height: number, cosLat: Float32Array) {
  const far = 1e6,
    d = new Float32Array(mask.length)
  for (let i = 0; i < mask.length; i++) d[i] = mask[i] === kind ? far : 0
  const relax = (i: number, j: number, step: number) => {
    if (d[j] + step < d[i]) d[i] = d[j] + step
  }
  // Two sweeps each way; the second carries distances across the wrapped meridian.
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let y = 0; y < height; y++) {
      const c = cosLat[y],
        diagonal = Math.hypot(c, 1)
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (!d[i]) continue
        relax(i, y * width + ((x + width - 1) % width), c)
        if (y > 0) {
          const up = (y - 1) * width
          relax(i, up + x, 1)
          relax(i, up + ((x + width - 1) % width), diagonal)
          relax(i, up + ((x + 1) % width), diagonal)
        }
      }
    }
    for (let y = height - 1; y >= 0; y--) {
      const c = cosLat[y],
        diagonal = Math.hypot(c, 1)
      for (let x = width - 1; x >= 0; x--) {
        const i = y * width + x
        if (!d[i]) continue
        relax(i, y * width + ((x + 1) % width), c)
        if (y < height - 1) {
          const down = (y + 1) * width
          relax(i, down + x, 1)
          relax(i, down + ((x + width - 1) % width), diagonal)
          relax(i, down + ((x + 1) % width), diagonal)
        }
      }
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = Math.min(d[i], LAVA_POOL_REACH * 2)
  return d
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** `x` shifted by whole turns to lie within half a turn of `near`. */
function unwrap(x: number, near: number, width: number) {
  while (x - near > width / 2) x -= width
  while (x - near < -width / 2) x += width
  return x
}

const f = (value: number) => value.toFixed(6)

/*
 * Lava from the baked map, after the noise helpers. The area tile is read as
 * a cubic B-spline at the pixel's mip, so shores are smooth close up and
 * everything filters when far. Channels are drawn from the line tile like the
 * river lines: each of the nine nearest cells' segment is evaluated at the
 * point; lines narrower than a pixel keep their area by growing fainter and,
 * unresolved, fade to the baked mean light. Pools wear the crust: plates of
 * three sizes whose seams live or heal by heat, fine cracks and open melt,
 * each fading to its mean before it is smaller than a pixel. No screen derivatives are taken here,
 * so it may run inside the land branch.
 */
export const lavaSampling = /* glsl */ `
uniform highp sampler2D uLavaMap;
/** One cycle per wrap of shared time, so motion is seamless. */
const float LAVA_CYCLE=6.28318530718/${NIGHT_PERIOD_SECONDS.toFixed(1)};
/** Heat in [0, 1] to colour: deep red crust, the lava colour, yellow, near white at the vents. */
vec3 lavaRamp(float heat) {
  vec3 tint=PLANET_LAVA;
  vec3 deep=tint*tint*tint*0.8,yellow=sqrt(tint),white=mix(sqrt(yellow),vec3(1.0),0.38);
  vec3 c=mix(deep,tint,smoothstep(0.28,0.69,heat));
  c=mix(c,yellow,smoothstep(0.67,0.94,heat));
  return mix(c,white,smoothstep(0.94,1.04,heat));
}
/** Light relative to a white-hot vent; mirrors lavaIntensity in lava.ts. */
float lavaIntensity(float heat) { return 0.06+1.5*heat*heat*heat; }
/** Mean light across a channel of a heat; mirrors lavaChannelMean in lava.ts. */
float lavaChannelMean(float heat) { return lavaIntensity(heat*0.95)*0.7*(1.0-0.38*(1.0-smoothstep(0.5,0.8,heat))); }
/** Emitted light at a heat. */
vec3 lavaHeat(float heat) { return lavaRamp(heat)*lavaIntensity(heat); }
/** The area tile (the map's top third) as a cubic B-spline at a mip level; rows clamp inside the tile. */
vec4 lavaArea(vec2 uv, float lod) {
  vec2 size=vec2(textureSize(uLavaMap,0))*vec2(1.0,1.0/3.0)/exp2(floor(lod));
  vec2 p=uv*size-0.5,i=floor(p),f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0,w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0,w3=f*f*f/6.0;
  vec2 g1=w2+w3,a=(i-0.5+w1/(w0+w1))/size,b=(i+1.5+w3/g1)/size;
  vec2 rows=vec2(0.5/size.y,1.0-0.5/size.y);
  a.y=clamp(a.y,rows.x,rows.y)/3.0;b.y=clamp(b.y,rows.x,rows.y)/3.0;
  return mix(mix(textureLod(uLavaMap,a,lod),textureLod(uLavaMap,vec2(b.x,a.y),lod),g1.x),
    mix(textureLod(uLavaMap,vec2(a.x,b.y),lod),textureLod(uLavaMap,b,lod),g1.x),g1.y);
}
/** The area tile filtered at a mip level, one tap, for light spread far from its source. */
vec4 lavaAreaBlur(vec2 uv, float lod) {
  float rows=float(textureSize(uLavaMap,0).y)/3.0/exp2(ceil(lod));
  return textureLod(uLavaMap,vec2(uv.x,clamp(uv.y,0.5/rows,1.0-0.5/rows)/3.0),lod);
}
/** One cell of the line tile: heat (0 none), half width, centreline point; the step downstream in dir. */
vec4 lavaCell(ivec2 c, ivec2 cells, out int dir) {
  c.x=((c.x%cells.x)+cells.x)%cells.x;c.y=clamp(c.y,0,cells.y-1);
  vec4 t=texelFetch(uLavaMap,ivec2(c.x>>1,cells.y/2+c.y),0);
  vec2 b=(c.x&1)==0?t.rg:t.ba;
  int b0=int(b.x*255.0+0.5),b1=int(b.y*255.0+0.5);
  dir=(b0>>1)&7;
  float halfWidth=0.1+0.075*float(((b0&1)<<2)|(b1>>6));
  vec2 point=(vec2(float((b1>>3)&7),float(b1&7))/7.0*2.0-1.0)*${f(LAVA_OFFSET)};
  return vec4(float(b0>>4)/15.0,halfWidth,point);
}
ivec2 lavaStep(int d) {
  // Mirrors lava.ts DX/DY, directions 0..7.
  return ivec2(d==0||d==1||d==7?1:(d==2||d==6?0:-1),d==1||d==2||d==3?1:(d==0||d==4?0:-1));
}
/**
 * Rivers at a point: x the molten body's cover, y heat along the nearest
 * channel, z the crusted margin's cover, w how close to the core (0 edge, 1
 * middle). Each of the nine nearest cells draws its segment downstream.
 */
vec4 lavaRivers(vec2 uv, vec3 n, float pxPerCell, out vec2 flow) {
  ivec2 cells=textureSize(uLavaMap,0)*ivec2(2,2)/ivec2(1,3);
  vec2 p=uv*vec2(cells)-0.5;
  // Sub-cell meanders: a gentle warp of where the pixel looks, not of the data.
  p+=(vec2(terrainNoise(n*160.0+4.1),terrainNoise(n*160.0-7.3))-0.5)*0.35;
  ivec2 c=ivec2(floor(p+0.5));
  vec2 metric=vec2(max(0.02,sqrt(max(0.0,1.0-n.y*n.y))),1.0);
  // Poured, not drawn: the banks pinch and swell into pools along the flow.
  float lobes=0.24+1.1*terrainNoise(n*40.0+9.0)+0.4*terrainNoise(n*128.0);
  float body=0.0,heat=0.0,margin=0.0,core=0.0,best=1e9;
  flow=vec2(0.0);
  for(int k=0;k<9;k++) {
    ivec2 cell=c+ivec2(k%3-1,k/3-1);
    int dir;
    vec4 t=lavaCell(cell,cells,dir);
    if(t.r<=0.0) continue;
    vec2 a=vec2(cell)+t.zw;
    ivec2 down=cell+lavaStep(dir);
    int ignored;
    vec4 u=lavaCell(down,cells,ignored);
    bool on=u.r>0.0;
    vec2 b=vec2(down)+(on?u.zw:vec2(0.0));
    float hb=on?u.r:t.r*0.6,wb=on?u.y:t.y*0.4;
    vec2 pa=(p-a)*metric,ba=(b-a)*metric;
    float along=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.0,1.0);
    float dist=length(pa-ba*along);
    float halfWidth=mix(t.y,wb,along)*lobes,halfPx=halfWidth*pxPerCell;
    // Lines narrower than a pixel keep their area: thinner becomes fainter.
    float cover=clamp(max(halfPx,0.5)+0.5-dist*pxPerCell,0.0,1.0)*min(1.0,halfPx*2.0);
    body=max(body,cover);
    core=max(core,clamp(1.0-dist/halfWidth,0.0,1.0)*cover);
    float rimPx=halfWidth*1.5*pxPerCell;
    margin=max(margin,clamp(max(rimPx,0.5)+0.5-dist*pxPerCell,0.0,1.0)*min(1.0,rimPx*2.0));
    flow+=ba*cover/max(length(ba),1e-4);
    // Heat runs along the segment; the nearest segment sets it.
    if(dist<best) { best=dist; heat=mix(t.r,hb,along); }
  }
  return vec4(body,heat,margin,core);
}
/**
 * Surface distance to the nearest plate edge, in cell units: the bisector
 * between the two nearest plate centres. Centres keep to the middle of their
 * cells, so the eight cells round the nearest corner hold the nearest two.
 * pair is a stable draw for the seam between those two plates.
 */
float lavaPlates(vec3 p, vec3 up, out float pair) {
  vec3 base=floor(p-0.5),f=p-base,first=vec3(0.0),second=vec3(0.0),c1=vec3(0.0),c2=vec3(0.0);
  float d1=8.0,d2=8.0;
  for(int k=0;k<8;k++) {
    vec3 c=vec3(float(k&1),float((k>>1)&1),float(k>>2)),r=c+0.2+0.6*forgeHash3(base+c)-f;
    float d=dot(r,r);
    if(d<d1) { d2=d1; second=first; c2=c1; d1=d; first=r; c1=c; }
    else if(d<d2) { d2=d; second=r; c2=c; }
  }
  pair=forgeHash(base*2.0+c1+c2+0.5);
  vec3 normal=normalize(second-first);
  // The sphere cuts each face at an angle: measure along the surface, so seams keep their width.
  float across=max(length(normal-up*dot(normal,up)),0.3);
  return dot(0.5*(first+second),normal)/across;
}
/**
 * One level of plates: x the cover of its glowing seams, y a heat offset.
 * Each seam lives or has healed by its own draw against live (the share
 * alive, which heat sets), so cooling crust merges into large irregular
 * plates; width and brightness vary between seams and along each. Narrower
 * than a pixel a seam spreads to one at the same light; unresolved, the
 * level is its mean.
 */
vec2 lavaSeams(vec3 at, vec3 up, float frequency, float footprint, float live, float width, float along) {
  float pixel=footprint*frequency,resolved=1.0-smoothstep(0.15,0.45,pixel);
  float mean=max(live-0.06,0.0)*min(1.0,2.6*width);
  if(resolved<=0.0||live<=0.0) return vec2(mean,0.0);
  float pair;
  float edge=lavaPlates(at*frequency,up,pair);
  float alive=clamp((live-pair)/0.12,0.0,1.0);
  // Pinches and swells along the seam (from a noise shared by the levels), and wide and narrow seams.
  float swell=0.45+1.1*abs(fract(along*2.0+pair*3.0)*2.0-1.0);
  float w=width*swell*(0.7+0.6*fract(pair*13.7));
  float wp=max(w,pixel*0.95);
  float line=(1.0-smoothstep(wp-min(wp*0.5,pixel*1.2),wp,edge))*(w/wp);
  // Hottest along the middle of the seam and where it swells.
  float middle=1.0-0.32*clamp(edge/wp,0.0,1.0);
  float rim=0.27*(1.0-smoothstep(0.0,wp*3.0,edge))*(w/wp);
  return vec2(mix(mean,max(line,rim)*alive,resolved),((fract(pair*7.3)-0.5)*0.14+(swell-1.0)*0.08+middle-0.84)*resolved);
}
/**
 * Light of a pool's crust at a heat (0 cold and closed, 1 hot and open) and a
 * depth from the shore (0..1); albedo is the crust's own. Heat is baked: it
 * falls with distance from where flows pour in and melt wells up. Hot crust
 * is small rafts between wide yellow seams and opens into melt; cooler crust
 * has larger plates and thinner, duller seams; cold crust is a few dull red
 * cracks or none. Unresolved, every scale is its mean.
 */
vec3 lavaCrust(vec3 n, float hot, float depth, float activity, float footprint, out vec3 albedo) {
  vec3 s=n+uCloudSeed*0.37;
  float t=uNightTime*LAVA_CYCLE;
  // Hot crust drifts as rafts, slowly back and forth; cold crust barely moves.
  float phase=terrainNoise(s*2.2+5.0)*10.0;
  vec3 m=n+vec3(sin(t*3.0+phase),sin(t*2.0+phase*1.3+1.0),cos(t*3.0+phase*0.7))*0.0012*(0.2+hot);
  // Fold the fracture lines at two scales. The same distorted coordinates
  // drive the temperature bands so melt and crust move together.
  vec3 at=m+uCloudSeed*0.11;
  vec3 fold=vec3(terrainNoise(m*17.0),terrainNoise(m*17.0+19.1),terrainNoise(m*17.0-7.3))-0.5;
  at+=fold*0.036;
  float fine=1.0-smoothstep(0.18,0.55,footprint*80.0);
  if(fine>0.0) {
    vec3 chips=vec3(terrainNoise(at*80.0),terrainNoise(at*80.0+5.1),terrainNoise(at*80.0-9.3))-0.5;
    at+=chips*(0.009*fine);
  }
  float detail=1.0-smoothstep(0.18,0.5,footprint*310.0);
  float grain=0.5;
  if(detail>0.0) {
    grain=mix(0.5,terrainNoise(m*310.0),detail);
    at+=(grain-0.5)*0.003;
  }
  float along=terrainNoise(at*45.0);
  float pulse=0.9+0.1*sin(t*60.0+phase*1.7);
  float bands=latticeFbm(at,35.0,4,0.74,footprint);
  hot=clamp(hot+bands*0.44*(0.4+0.6*depth),0.0,1.0);
  float seamHeat=(0.35+0.55*hot)*mix(0.85,1.0,activity);
  vec3 glow=lavaHeat(0.2+0.32*hot)*(0.06+0.65*hot*hot);
  // Large plates; seams die off as the crust cools.
  vec2 big=lavaSeams(at,n,19.0,footprint,smoothstep(0.08,0.4,hot)*0.86,mix(0.008,0.034,hot),along);
  float seams=big.x;
  glow=mix(glow,lavaHeat(seamHeat+big.y)*pulse,big.x);
  // Hotter crust is broken into smaller plates, and the hottest into rubble.
  vec2 middle=lavaSeams(at,n,53.0,footprint,smoothstep(0.23,0.7,hot)*0.8,mix(0.008,0.039,hot),along);
  seams=max(seams,middle.x);
  glow=mix(glow,lavaHeat((seamHeat+middle.y)*0.95)*pulse,middle.x);
  float open=smoothstep(0.62,0.98,hot);
#if PLANET_DETAIL_LAYERS >= 2
  // The hottest crust breaks into rubble.
  vec2 small=lavaSeams(at,n,125.0,footprint,smoothstep(0.5,0.92,hot)*0.67,mix(0.012,0.055,hot),along);
  seams=max(seams,small.x);
  glow=mix(glow,lavaHeat((seamHeat+small.y)*0.95),small.x);
  // Fine cooling cracks across warm plates, seen only close up.
  float pixel3=footprint*240.0;
  float resolved3=1.0-smoothstep(0.2,0.5,pixel3);
  float crackLine=resolved3>0.0&&hot>0.02?1.0-abs(terrainNoise(at*240.0)*2.0-1.0):0.0;
  glow+=lavaHeat(0.3)*mix(0.06,smoothstep(0.92,0.99,crackLine),resolved3)*hot*0.8;
#endif
  // Bright melt wells up through a shredded skin. Wider ripples remain
  // visible from orbit, with rafts of cooling basalt on top at close range.
  if(open>0.0) {
    vec3 swirl=vec3(sin(t*20.0),cos(t*20.0),sin(t*13.0))*0.3;
    float skin=latticeFbm(mix(m,at,0.55)+swirl*0.004,100.0,4,0.8,footprint);
    float raft=smoothstep(-0.06,0.14,skin+0.24*(0.84-hot));
    float meltHeat=clamp(0.32+0.52*hot-0.37*skin+0.2*(grain-0.5),0.0,1.0)*mix(0.82,1.0,activity);
    vec3 melt=lavaHeat(meltHeat)*(1.0-0.97*raft);
    glow=mix(glow,melt,open);
    seams=max(seams,open*(1.0-raft));
  }

  albedo=mix(mix(vec3(0.085,0.075,0.07),vec3(0.045,0.04,0.037),hot)*(0.8+0.4*grain),vec3(0.2,0.05,0.015),seams);
  // Scattered light softens the transition from exposed melt to black crust.
  return glow+lavaRamp(0.42)*smoothstep(0.38,0.96,hot)*0.13;
}
/**
 * Lava over finished land albedo: basalt fields, rivers with crusted margins,
 * and pools under their crust. Returns the albedo; light is the lava's own
 * emission (display space, before day and veil), pool the melt's cover.
 */
vec3 lavaSurface(vec3 land, vec3 n, vec2 uv, float footprint, out vec3 light, out float pool) {
  light=vec3(0.0);
  pool=0.0;
  float pxPerCell=${f((Math.PI * 2) / 1024)}/max(footprint,1e-7);
  float lod=max(0.0,log2(0.5/pxPerCell));
  // One tap a mip coarser covers the spline's footprint: most land has no lava near.
  vec4 near=lavaAreaBlur(uv,lod+1.0);
  if(near.r<0.25&&near.g<0.003&&near.b<0.0015) return land;
  vec4 area=lavaArea(uv,lod);
  // Lower strength calms the system: cooler, more crusted, dimmer, but still there; 0 shows nothing.
  float activity=uLava,shown=smoothstep(0.0,0.15,uLava),bright=mix(0.5,1.0,uLava)*shown;
  float meanLight=area.b*${f(LAVA_MEAN_SCALE)};
  // Pools: the shore is the signed distance, roughened at every resolved scale for bays and islands.
  float signed=(area.r-0.5)*${f(2 * LAVA_POOL_REACH)};
  // The two scales of roughening only affect a band around the shore.
  const float ROUGH=2.6,CHIPS=0.7;
  float shoreWidth=0.7/pxPerCell+0.04;
  pool=signed>0.0?1.0:0.0;
  if(abs(signed)<ROUGH+CHIPS+shoreWidth) {
    float rough=latticeFbm(n+uCloudSeed*0.37-37.0,14.0,min(PLANET_RELIEF_OCTAVES,5),0.6,footprint)*ROUGH;
    rough+=latticeFbm(n,95.0,4,0.65,footprint)*CHIPS;
    pool=smoothstep(-shoreWidth,shoreWidth,signed+rough);
  }
  pool*=shown;
  vec3 albedo=land;
  // Basalt fields: fresh flows glassy black, older lobes brown and dusty at their edges.
  vec3 basalt=vec3(0.0);
  float basaltCover=0.0;
  if((area.g>0.05||meanLight>0.0)&&pool<1.0) {
    float age=latticeFbm(n+uCloudSeed*0.3-23.0,9.0,3,0.6,footprint);
    float aged=smoothstep(-0.35,0.35,age);
    float dusted=mix(0.55,1.0,smoothstep(0.1,0.6,area.g+terrainNoise(n*60.0+age)*0.3-0.15));
    basalt=mix(vec3(0.075,0.07,0.068),vec3(0.16,0.13,0.11),aged)*mix(1.0,1.6,smoothstep(0.3,0.7,terrainNoise(n*90.0+5.0))*0.4);
    basaltCover=smoothstep(0.05,0.5,area.g)*dusted*mix(0.45,1.0,smoothstep(0.35,0.6,terrainNoise(n*70.0-3.0)+area.g*0.3))*shown;
  }
  // Rivers. Unresolved, they are the baked mean light in the nearest channel's colour.
  float lineWeight=0.0;
  vec4 rivers=vec4(0.0);
  vec2 flow=vec2(0.0);
  // Unresolved channels take a colour from how bright they are on average, smooth across cells.
  float nearHeat=0.42+0.46*smoothstep(0.0,0.25,meanLight);
#if PLANET_DETAIL_LAYERS >= 2
  // Lines reach a cell or so from their channel; the mean's faint spline tail reaches further.
  lineWeight=meanLight>0.0015?smoothstep(0.9,2.1,pxPerCell):0.0;
  if(lineWeight>0.0) rivers=lavaRivers(uv,n,pxPerCell,flow);
#endif
  float heat=mix(nearHeat,rivers.y,lineWeight)*mix(0.8,1.0,activity);
  float t=uNightTime*LAVA_CYCLE;
  // Slow pulses travel down the channels: phase follows heat, which falls downstream.
  float pulse=1.0+0.08*sin(heat*30.0+t*120.0)*lineWeight;
  // Close up, crust rafts ride the molten surface downstream, torn by bright seams;
  // the banks are crusted. Unresolved, both are their mean, as the bake assumes.
  float raftPixel=footprint*${f(RAFT_FREQUENCY)};
  float raftResolved=(1.0-smoothstep(0.18,0.45,raftPixel))*lineWeight;
  float rafts=0.35;
  if(raftResolved>0.0) {
    vec3 east=normalize(vec3(-n.z,0.0,n.x)+vec3(1e-6,0.0,0.0)),north=cross(east,n);
    vec3 downstream=(east*flow.x+north*flow.y)/max(length(flow),1e-4);
    // Two phases of the same drift, crossfaded, so the surface keeps moving without stretching.
    float drift=uNightTime*${f(RAFT_CYCLES / NIGHT_PERIOD_SECONDS)};
    float p1=fract(drift),p2=fract(drift+0.5);
    vec3 q=n*${f(RAFT_FREQUENCY)}+uCloudSeed*3.0;
    float r1=terrainNoise(q-downstream*p1*${f(RAFT_STEP)});
    float r2=terrainNoise(q-downstream*p2*${f(RAFT_STEP)}+5.3);
    float raft=mix(r1,r2,abs(p1*2.0-1.0));
    rafts=mix(rafts,smoothstep(0.44,0.66,raft),raftResolved);
  }
  // Hotter lava stays open; cooler lava crusts over. The bank is crusted too.
  float crusted=rafts*(1.0-0.25*smoothstep(0.7,1.0,heat))*(1.0-0.25*rivers.w);
  float bank=(1.0-smoothstep(0.0,0.65,rivers.w))*lineWeight;
  float surface=mix(1.0,0.28,crusted)*mix(1.0,0.45,bank);
  // Cooler stretches roof over with crust, lit only through skylights; the mean counts them.
  float cooler=1.0-smoothstep(0.5,0.8,heat);
  if(lineWeight>0.0&&cooler>0.0) {
    float roof=smoothstep(0.45,0.58,terrainNoise(n*24.0+uCloudSeed*2.0))*cooler;
    float skyResolved=1.0-smoothstep(0.15,0.4,footprint*420.0);
    float skylight=skyResolved>0.0?smoothstep(0.6,0.72,terrainNoise(n*420.0+7.0))*1.2:0.0;
    surface*=mix(1.0,mix(0.15,skylight,skyResolved),roof);
  }
  // Brighter and darker stretches along the flow, where it runs open or skinned over.
  float mottleResolved=(1.0-smoothstep(0.15,0.4,footprint*110.0))*lineWeight;
  if(mottleResolved>0.0) surface*=mix(1.0,0.18+1.55*terrainNoise(n*110.0-uCloudSeed),mottleResolved);
  // A hot thread down the middle of a duller, crusting body.
  float across=mix(0.95,mix(0.64,1.16,pow(rivers.w,0.7)),lineWeight);
  vec3 riverLight=lavaHeat(heat*mix(1.0,0.85,crusted)*across)*surface*pulse;
  // Moving melt is brighter than a pool's skin: active rivers read from orbit.
  vec3 channels=mix(lavaRamp(nearHeat)*meanLight,riverLight*rivers.x,lineWeight)*bright*1.8;
  light+=channels*(1.0-pool);
  // Levees: dark crust beyond the banks, glowing dull where it is still hot.
  light+=lavaHeat(0.3)*0.35*max(rivers.z-rivers.x,0.0)*heat*lineWeight*bright*(1.0-pool);
  float riverCover=max(rivers.z*lineWeight,min(1.0,meanLight/max(lavaChannelMean(nearHeat),1e-3)))*shown;
  basaltCover=max(basaltCover,riverCover*0.95);
  albedo=mix(albedo,basalt*mix(1.0,0.6,rivers.z*lineWeight),basaltCover*(1.0-pool));
  // Light caught on the hot channel walls and the cooling ground beside them.
  light+=lavaRamp(0.46)*meanLight*0.45*lineWeight*bright*(1.0-pool);
  // The pools' crust.
  if(pool>0.0) {
    float depth=smoothstep(0.0,3.0,signed);
    float hot=clamp(area.a*mix(0.85,1.05,depth)*mix(0.7,1.0,activity),0.0,1.0);
    vec3 crust;
    vec3 melt=lavaCrust(n,hot,depth,activity,footprint,crust);
    // Channels and rifts can run into a pool. Keep their hot cores visible
    // through the cooler crust instead of cutting them off at the shore.
    light+=max(melt*bright,channels)*pool;
    albedo=mix(albedo,crust,pool);
  }
  return albedo;
}
`

/**
 * Lava light into the frame, after clouds: hot cores by day, the full
 * glow through twilight and night, a soft halo on the ground around it and
 * cloud and dust lit from below, both spread from coarse mips of the map.
 */
export const lavaEmission = /* glsl */ `
  if(uLava>0.0) {
    float lavaNight=nightSide(sunDot);
    float veil=cloudOpacity*edge;
    vec3 warm=lavaRamp(0.5)*mix(0.5,1.0,uLava)*smoothstep(0.0,0.15,uLava);
    // Light reaching the ground around the lava, and cloud and dust overhead:
    // channels and pools spread by coarse mips, read smoothly so they never trace an outline.
    // Hot rivers and hot seas light their surroundings; crusted seas hardly at all.
    vec4 nearArea=lavaAreaBlur(uv,2.0);
    vec3 spill=warm*(nearArea.b*${f(LAVA_MEAN_SCALE)}*2.1+smoothstep(0.32,0.6,nearArea.r)*(0.02+0.45*nearArea.a*nearArea.a))*0.45*coast*(1.0-lavaPool);
    vec3 under=vec3(0.0);
    if(veil+dust>0.01) {
      vec4 farArea=lavaAreaBlur(uv,5.0);
      under=warm*(farArea.b*${f(LAVA_MEAN_SCALE)}+smoothstep(0.32,0.6,farArea.r)*(0.1+0.5*farArea.a))*1.3;
    }
    // Keep detail and colour in the hottest channels. Direct sun washes
    // out the cooler crust first, leaving the vents incandescent by day.
    float peak=max(lavaLight.r,max(lavaLight.g,lavaLight.b));
    vec3 ember=lavaLight/(1.0+peak*0.8);
    float daylight=0.12+0.38*smoothstep(0.1,1.0,peak);
    vec3 ground=(ember*mix(daylight,1.0,lavaNight)+spill*lavaNight)*coast;
    gl_FragColor.rgb+=(ground*(1.0-veil*0.85)*(1.0-dust*0.35)+under*lavaNight*min(1.0,veil+dust*0.6))*2.5;
  }
`
