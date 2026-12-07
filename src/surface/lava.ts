import { fbm } from '../generator/noise.js'
import { blur, MinHeap } from './grid.js'

/*
 * A baked lava map for volcanic worlds, derived once from a solid world's
 * canonical field and drainage in the surface worker, beside the settlement
 * map. Presentation only: nothing here changes height, land/water or biomes.
 *
 * 1. Sources: a seeded handful of vents on high ground and mountain belts,
 *    and a few fissure rifts traced as long bent arcs along the belts.
 * 2. Flow: Monte Carlo steepest descent on the depression-filled height, each
 *    path on its own small random perturbation of it (DOWNFLOW, Favalli et al.
 *    2005), so flows follow valleys, braid on flats and rejoin. A flow stops
 *    at its length, at the shore, or in a depression it fills as a lava lake.
 *    Older eruptions take wider paths and leave cooled basalt fields.
 * 3. Channels: cells most paths cross, with a smoothed centreline point and
 *    their heat, which falls with distance from the source.
 * 4. Bake at field resolution, two RGBA8 tiles stacked vertically:
 *    - lines (texel fetch): channel cells, drawn as segments like the
 *      rivers: R heat (0 none), G the step downstream (low 3 bits, 8 if
 *      any) and half width (high 4 bits), B/A the centreline point in the cell;
 *    - area (filtered, mipmapped): R lake depth, G cooled flow cover, B the
 *      channels' mean light (coverage times intensity), A the active flow
 *      fields (cover times heat), brightest at the vents.
 */

/** Channel half width at full scale in the A channel, in field texels. */
export const LAVA_HALF_WIDTH = 0.3
/** Lake depth (field units) at full scale in the area tile. */
export const LAVA_LAKE_DEPTH = 0.012
/** Mean light at full scale in the area tile's B channel. */
export const LAVA_MEAN_SCALE = 0.5

/** Light a channel gives off at a heat in [0, 1], relative to a white-hot vent; the shader mirrors it. */
export const lavaIntensity = (heat: number) => 0.1 + 0.9 * heat * heat * heat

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
type Source = { x: number; y: number; length: number; heat: number; paths: number; perturb: number; active: boolean }
/** A polyline in field texels, unwrapped in x, with heat per point. */
type Line = { points: [number, number][]; heat: number[]; half: number[] }

export function buildLava({ field, biomes, smooth, filled, width, height, sea, seed }: LavaInput) {
  const count = width * height
  const rand = random(seed ^ 0x1a7a)
  const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(Math.PI * 2 * rand())
  const wrapX = (x: number) => ((x % width) + width) % width
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + wrapX(x)
  const cosLat = new Float32Array(height)
  for (let y = 0; y < height; y++) cosLat[y] = Math.max(0.02, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))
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
  const key = new Float32Array(count)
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
    }
  }
  const order = Array.from(key.keys())
    .filter(i => key[i] > 0)
    .sort((a, b) => key[b] - key[a])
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
    sources.push({ x, y, length: Math.max(50, Math.min(300, 140 * Math.exp(normal() * 0.45))), heat: 1, paths: 32, perturb: 0.003, active })
  }
  const vents = sources.slice()

  // Rifts: long bent arcs along the belts' contours, started on belts away from the vents.
  const rifts: Line[] = []
  const soft = blur(smooth, width, height, 3)
  const riftCount = 1 + Math.floor(rand() * 3) + (landArea > 150000 ? 1 : 0)
  for (const i of order) {
    if (rifts.length >= riftCount) break
    const x = i % width,
      y = (i - x) / width,
      v = direction(x, y)
    if (ridge(i) < 0.15 || placed.some(other => distance(v, other) < 30)) continue
    // Trace both ways from the start, turning steadily (a bent arc) and leaning along the contour.
    const bend = (rand() < 0.5 ? -1 : 1) * (0.012 + rand() * 0.02)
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
        const turn = bend * sign + (fbm(direction(px, py), 9, seed ^ 0x2f1, 2) - 0.5) * 0.08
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
    const heat = points.map((_, k) => 0.95 * (1 - 0.6 * Math.pow(Math.abs((k / (n - 1)) * 2 - 1), 2)))
    rifts.push({ points, heat, half: heat.map(h => 0.06 + 0.08 * h) })
    placed.push(v)
    // Flows pour from along the fissure, down both flanks.
    for (let k = 2; k < n - 2; k += 3)
      sources.push({
        x: wrapX(Math.floor(points[k][0])),
        y: Math.floor(points[k][1]),
        length: 16 + rand() * 30,
        heat: heat[k],
        paths: 8,
        perturb: 0.004,
        active: true,
      })
  }

  // 2. Flows: perturbed steepest descent from every source. Active and old eruptions accumulate apart.
  const hits = new Float32Array(count),
    old = new Float32Array(count),
    heat = new Float32Array(count),
    lakeSeed = new Float32Array(count)
  const edges = new Map<number, number>()
  const stamp = new Int32Array(count)
  let pathId = 0
  const run = (source: Source, length: number, perturb: number, record: boolean) => {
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
        if (record && filled[i] - smooth[i] > 0.004) lakeSeed[i] += 0.25 / source.paths
        break
      }
      stamp[i] = id
      const t = travelled / length
      if (record) {
        hits[i] += 1 / source.paths
        // Channels stay hot for most of their run and cool toward the flow front.
        heat[i] = Math.max(heat[i], source.heat * Math.pow(Math.max(0, 1 - Math.pow(t, 1.2)), 1.2))
      } else old[i] += 1 / source.paths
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
        const step = Math.hypot(DX[d] * cosLat[y], DY[d])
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
            bestRun = Math.hypot(DX[d] * cosLat[y], DY[d])
          }
        }
        if (best < 0) break
      }
      if (record) edges.set(i * 8 + bestCode, (edges.get(i * 8 + bestCode) ?? 0) + 1)
      // Filling a hollow on the way costs a flow some of its length.
      travelled += bestRun * (filled[best] - smooth[best] > 0.004 ? 2.5 : 1)
      i = best
      // The tar shore ends a flow; a depression fills with it.
      if (!land[i]) break
      // Lava crossing a hollow pools in it on the way through.
      if (record && filled[i] - smooth[i] > 0.006) lakeSeed[i] += Math.max(0, 1 - travelled / length) / source.paths
    }
  }
  for (const source of sources) {
    if (source.active) for (let k = 0; k < source.paths; k++) run(source, source.length, source.perturb, true)
    // Older eruptions spread wider and farther; dormant vents have only these.
    const oldPaths = source.paths === 8 ? 4 : 20
    for (let k = 0; k < oldPaths; k++) run({ ...source, paths: oldPaths }, source.length * 1.6, source.perturb * 3, false)
  }

  // Lava lakes: each fed depression fills from its lowest ground, in proportion to what reached it.
  const lake = new Float32Array(count)
  const heap = new MinHeap(count),
    inLake = new Uint8Array(count)
  for (let s = 0; s < count; s++) {
    if (lakeSeed[s] <= 0 || inLake[s]) continue
    const budget = Math.round(2 + lakeSeed[s] * 30)
    heap.size = 0
    heap.push(smooth[s], s)
    inLake[s] = 1
    const members: number[] = []
    let top = smooth[s]
    while (heap.size && members.length < budget) {
      const i = heap.pop()
      if (smooth[i] > filled[i] - 0.002 && members.length > 1) break
      members.push(i)
      top = Math.max(top, smooth[i])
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
    if (members.length < 4) continue
    for (const i of members) lake[i] = Math.max(lake[i], top + 0.003 - smooth[i])
  }
  // Summit craters: active vents glow, and some hold a small lake.
  const summit = new Float32Array(count)
  for (const vent of vents) {
    if (!vent.active) continue
    // Some summits hold an open lava lake.
    const crater = rand() < 0.55 ? 0.5 + rand() * 0.6 : 0
    for (let dy = -6; dy <= 6; dy++)
      for (let dx = -12; dx <= 12; dx++) {
        const y = vent.y + dy
        if (y < 0 || y >= height) continue
        const ex = dx * cosLat[y],
          r2 = ex * ex + dy * dy
        const i = at(vent.x + dx, y)
        summit[i] += Math.exp(-r2 / 8)
        if (r2 < crater * crater * 2.5) lake[i] = Math.max(lake[i], LAVA_LAKE_DEPTH * Math.max(0, 1 - r2 / (crater * crater * 2.5)))
      }
  }

  // 3. Channels: cells enough paths cross, with the most travelled step out of each.
  const channel = new Uint8Array(count),
    next = new Int32Array(count).fill(-1),
    previous = new Int32Array(count).fill(-1),
    nextCount = new Float32Array(count)
  // Weak side strokes beside a strong channel are dropped; braids of comparable strength stay.
  const strongest = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (hits[i] < 0.06) continue
    const x = i % width,
      y = (i - x) / width
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) strongest[i] = Math.max(strongest[i], hits[at(x + dx, y + dy)])
  }
  for (let i = 0; i < count; i++) if (hits[i] >= Math.max(0.06, strongest[i] * 0.35) && land[i] && lake[i] <= 0) channel[i] = 1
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
    for (let j = anyNext[i]; j >= 0 && bridge.length < 5 && land[j] && lake[j] <= 0; j = anyNext[j]) {
      if (channel[j]) {
        for (const k of bridge) channel[k] = 1
        break
      }
      bridge.push(j)
    }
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
  let offsetX = new Float32Array(count),
    offsetY = new Float32Array(count)
  for (let i = 0; i < count; i++)
    if (channel[i]) {
      offsetX[i] = (hash(i, seed ^ 0x77) - 0.5) * 0.5
      offsetY[i] = (hash(i, seed ^ 0x78) - 0.5) * 0.5
    }
  for (let pass = 0; pass < 5; pass++) {
    const nx = offsetX.slice(),
      ny = offsetY.slice()
    for (let i = 0; i < count; i++) {
      if (!channel[i] || next[i] < 0 || previous[i] < 0) continue
      const [ax, ay] = relative(i, next[i], offsetX, offsetY),
        [bx, by] = relative(i, previous[i], offsetX, offsetY)
      nx[i] = Math.max(-0.42, Math.min(0.42, offsetX[i] * 0.4 + (ax + bx) * 0.3))
      ny[i] = Math.max(-0.42, Math.min(0.42, offsetY[i] * 0.4 + (ay + by) * 0.3))
    }
    offsetX = nx
    offsetY = ny
  }
  const halfWidth = (i: number) => 0.07 + 0.23 * Math.sqrt(Math.min(1, hits[i]))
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
  for (const { points, heat: heats, half } of rifts) {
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
        drawnHeat[i] = heats[k - 1] + (heats[k] - heats[k - 1]) * t
        drawnHalf[i] = half[k - 1] + (half[k] - half[k - 1]) * t
        offsetX[i] = Math.max(-0.5, Math.min(0.5, px - cx - 0.5))
        offsetY[i] = Math.max(-0.5, Math.min(0.5, py - cy - 0.5))
        drawnNext[i] = -1
        if (previousCell >= 0) drawnNext[previousCell] = i
        previousCell = i
      }
    }
  }

  // 4. Bake. Drawn cells keep their heat, step downstream, half width and point, as the rivers do.
  const out = new Uint8Array(count * 8)
  const mean = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (!drawn[i]) continue
    const x = i % width,
      y = (i - x) / width,
      o = i * 4
    let code = 0
    const j = drawnNext[i]
    if (j >= 0) {
      const jx = j % width,
        jy = (j - jx) / width
      let dx = jx - x
      if (dx > width / 2) dx -= width
      if (dx < -width / 2) dx += width
      const d = DX.findIndex((value, k) => value === dx && DY[k] === jy - y)
      if (d >= 0) code = d | 8
      // Mean light: the segment's area times its intensity, laid down in half-texel steps.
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
        mean[at(Math.floor(ax + (bx - ax) * t), Math.floor(ay + (by - ay) * t))] += (length / steps) * 2 * w * lavaIntensity(h)
      }
    }
    out[o] = Math.max(1, Math.min(255, Math.round(drawnHeat[i] * 255)))
    out[o + 1] = code | (Math.round(Math.min(1, drawnHalf[i] / LAVA_HALF_WIDTH) * 15) << 4)
    out[o + 2] = Math.round(Math.max(-1, Math.min(1, offsetX[i] / 0.5)) * 127.5 + 127.5)
    out[o + 3] = Math.round(Math.max(-1, Math.min(1, offsetY[i] / 0.5)) * 127.5 + 127.5)
  }
  // Cooled flows: older eruptions' fields, the active channels' levees, and crust round the lakes.
  const crust = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (!land[i]) continue
    crust[i] = Math.min(1, old[i] * 6 + hits[i] * 4 + (lake[i] > 0 ? 0.8 : 0))
  }
  const cooled = blur(crust, width, height, 2)
  // Active flow fields: where this eruption's paths spread, hotter near the source.
  const spread = new Float32Array(count)
  for (let i = 0; i < count; i++) spread[i] = Math.min(1, hits[i] * 2.5) * heat[i]
  const flowField = blur(spread, width, height, 1)
  const area = count * 4
  for (let i = 0; i < count; i++) {
    const o = area + i * 4
    out[o] = Math.round(Math.min(1, lake[i] / LAVA_LAKE_DEPTH) * 255)
    out[o + 1] = land[i] ? Math.round(Math.min(1, cooled[i] * 1.3) * 255) : 0
    out[o + 2] = Math.round(Math.min(1, mean[i] / LAVA_MEAN_SCALE) * 255)
    out[o + 3] = land[i] ? Math.round(Math.min(1, flowField[i] * 1.6 + summit[i] * 0.4) * 255) : 0
  }
  let channels = 0
  for (let i = 0; i < count; i++) channels += channel[i]
  return { map: out, vents: vents.length, rifts: rifts.length, channels }
}

/** `x` shifted by whole turns to lie within half a turn of `near`. */
function unwrap(x: number, near: number, width: number) {
  while (x - near > width / 2) x -= width
  while (x - near < -width / 2) x += width
  return x
}

const f = (value: number) => value.toFixed(6)

/*
 * Lava from the baked map, after the noise helpers. The area tile is read as a
 * cubic B-spline at the pixel's mip, so lakes have smooth shores close up and
 * everything filters when far. Channels are drawn from the line tile like the
 * river lines: each of the nine nearest texels' line is evaluated at the
 * point, and lines narrower than a pixel keep their area by growing fainter;
 * unresolved, they fade to the baked mean light at the same total.
 */
export const lavaSampling = /* glsl */ `
uniform highp sampler2D uLavaMap;
/** Heat in [0, 1] to colour: deep red crust, the lava colour, yellow, near white at the vents. */
vec3 lavaRamp(float heat) {
  vec3 tint=PLANET_LAVA;
  vec3 deep=tint*tint*0.7,yellow=sqrt(tint),white=mix(sqrt(yellow),vec3(1.0),0.65);
  vec3 c=mix(deep,tint,smoothstep(0.1,0.45,heat));
  c=mix(c,yellow,smoothstep(0.5,0.85,heat));
  return mix(c,white,smoothstep(0.86,1.0,heat));
}
/** Light relative to a white-hot vent; mirrors lavaIntensity in lava.ts. */
float lavaIntensity(float heat) { return 0.1+0.9*heat*heat*heat; }
/** The area tile (the map's lower half) as a cubic B-spline at a mip level; rows clamp inside the tile. */
vec4 lavaAreaAt(vec2 uv, float lod) {
  vec2 size=vec2(textureSize(uLavaMap,0))*vec2(1.0,0.5)/exp2(floor(lod));
  vec2 p=uv*size-0.5,i=floor(p),f=fract(p);
  vec2 w0=pow(1.0-f,vec2(3.0))/6.0,w1=(3.0*f*f*f-6.0*f*f+4.0)/6.0;
  vec2 w2=(-3.0*f*f*f+3.0*f*f+3.0*f+1.0)/6.0,w3=f*f*f/6.0;
  vec2 g1=w2+w3,a=(i-0.5+w1/(w0+w1))/size,b=(i+1.5+w3/g1)/size;
  vec2 rows=vec2(0.5/size.y,1.0-0.5/size.y);
  a.y=(clamp(a.y,rows.x,rows.y)+1.0)*0.5;b.y=(clamp(b.y,rows.x,rows.y)+1.0)*0.5;
  return mix(mix(textureLod(uLavaMap,a,lod),textureLod(uLavaMap,vec2(b.x,a.y),lod),g1.x),
    mix(textureLod(uLavaMap,vec2(a.x,b.y),lod),textureLod(uLavaMap,b,lod),g1.x),g1.y);
}
/** The area tile, filtered at a mip level, for halos. */
vec4 lavaAreaBlur(vec2 uv, float lod) {
  float rows=float(textureSize(uLavaMap,0).y)*0.5/exp2(ceil(lod));
  return textureLod(uLavaMap,vec2(uv.x,(clamp(uv.y,0.5/rows,1.0-0.5/rows)+1.0)*0.5),lod);
}
/** The line tile (the map's upper half), one texel. */
vec4 lavaLineTexel(ivec2 p, ivec2 size) {
  p.x=((p.x%size.x)+size.x)%size.x;p.y=clamp(p.y,0,size.y-1);
  return texelFetch(uLavaMap,p,0);
}
ivec2 lavaStep(int d) {
  // Mirrors lava.ts DX/DY, directions 0..7.
  return ivec2(d==0||d==1||d==7?1:(d==2||d==6?0:-1),d==1||d==2||d==3?1:(d==0||d==4?0:-1));
}
vec2 lavaOffset(vec4 t) { return (t.ba*255.0-127.5)/127.5*0.5; }
float lavaHalf(vec4 t) { return float(int(t.g*255.0+0.5)>>4)/15.0*${f(LAVA_HALF_WIDTH)}; }
/**
 * Channels at a point: x coverage, y heat (continuous along the channel), z
 * levee coverage, w how close to a channel's core (0..1). Each of the nine
 * nearest cells draws its segment to its downstream neighbour, as the rivers do.
 */
vec4 lavaLines(vec2 uv, vec3 n, float pxPerCell) {
  ivec2 size=textureSize(uLavaMap,0)/ivec2(1,2);
  vec2 p=uv*vec2(size)-0.5;
  // Sub-cell meanders: a gentle warp of where the pixel looks, not of the data.
  p+=(vec2(terrainNoise(n*420.0+4.1),terrainNoise(n*420.0-7.3))-0.5)*0.3
    +(vec2(terrainNoise(n*1300.0+2.9),terrainNoise(n*1300.0-6.1))-0.5)*0.06;
  ivec2 c=ivec2(floor(p+0.5));
  vec2 metric=vec2(max(0.02,sqrt(max(0.0,1.0-n.y*n.y))),1.0);
  float coverage=0.0,heat=0.0,levee=0.0,core=0.0,best=1e9;
  for(int k=0;k<9;k++) {
    ivec2 cell=c+ivec2(k%3-1,k/3-1);
    vec4 t=lavaLineTexel(cell,size);
    if(t.r<=0.0) continue;
    vec2 a=vec2(cell)+lavaOffset(t);
    int code=int(t.g*255.0+0.5)&15;
    vec2 b=a;
    float ha=t.r,hb=t.r,wa=lavaHalf(t),wb=wa;
    if(code>=8) {
      ivec2 next=cell+lavaStep(code&7);
      vec4 u=lavaLineTexel(next,size);
      bool on=u.r>0.0;
      b=vec2(next)+(on?lavaOffset(u):vec2(0.0));
      hb=on?u.r:ha*0.6;
      wb=on?lavaHalf(u):wa*0.5;
    }
    vec2 pa=(p-a)*metric,ba=(b-a)*metric;
    float along=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.0,1.0);
    float dist=length(pa-ba*along);
    float halfWidth=mix(wa,wb,along),halfPx=halfWidth*pxPerCell;
    // Lines narrower than a pixel keep their area: thinner becomes fainter.
    float cover=clamp(max(halfPx,0.5)+0.5-dist*pxPerCell,0.0,1.0)*min(1.0,halfPx*2.0);
    coverage=max(coverage,cover);
    core=max(core,(1.0-smoothstep(0.0,halfWidth,dist))*cover);
    float rimPx=halfWidth*2.6*pxPerCell;
    levee=max(levee,clamp(max(rimPx,0.5)+0.5-dist*pxPerCell,0.0,1.0)*min(1.0,rimPx*2.0));
    // Heat runs along the segment; the nearest segment sets it.
    if(dist<best) { best=dist; heat=mix(ha,hb,along); }
  }
  return vec4(coverage,heat,levee,core);
}
/**
 * Lava over finished land albedo: black basalt flows, channels with dark
 * levees, crusted lakes and glowing summits. Returns the albedo; light is the
 * lava's own emission (display space, before day and veil).
 */
vec3 lavaSurface(vec3 land, vec3 n, vec2 uv, float footprint, out vec3 light) {
  light=vec3(0.0);
  float pxPerCell=${f((Math.PI * 2) / 1024)}/max(footprint,1e-7);
  float lod=max(0.0,log2(1.0/pxPerCell));
  vec4 area=lavaAreaAt(uv,lod);
  if(area.g<0.004&&area.b<0.002&&area.a<0.004&&area.r<0.02) return land;
  float meanLight=area.b*${f(LAVA_MEAN_SCALE)};
  float lineWeight=0.0;
  vec4 lines=vec4(0.0);
  // Colour of the unresolved mean: the heat of the nearest channel.
  ivec2 size=textureSize(uLavaMap,0)/ivec2(1,2);
  float nearHeat=max(lavaLineTexel(ivec2(uv*vec2(size)),size).r,0.45);
#if PLANET_DETAIL_LAYERS >= 2
  lineWeight=meanLight>0.0?smoothstep(1.3,2.8,pxPerCell):0.0;
  if(lineWeight>0.0) lines=lavaLines(uv,n,pxPerCell);
#endif
  float heat=mix(nearHeat,lines.y,lineWeight);
  // Slow pulses travel down the channels: phase follows heat, which falls downstream.
  float pulse=1.0+0.45*sin(heat*40.0-uNightTime*${f((Math.PI * 2 * 240) / 7200)})*lineWeight;
  // The core runs hotter than the channel's crusted edges.
  float channelHeat=heat*mix(0.8,1.05,lines.w);
  float channel=mix(meanLight/max(lavaIntensity(nearHeat),1e-3),lines.x,lineWeight);
  // Close up, cooler channels crust over in patches, with open skylights between; the mean holds.
  float crustFade=(1.0-smoothstep(0.25,0.6,900.0*footprint))*(1.0-smoothstep(0.8,0.95,heat));
  float skylights=crustFade>0.0?mix(1.0,mix(0.4,1.6,smoothstep(0.38,0.62,terrainNoise(n*900.0+heat*3.0))),crustFade):1.0;
  light+=lavaRamp(channelHeat)*mix(meanLight,lavaIntensity(channelHeat)*lines.x*pulse*skylights,lineWeight);
  // Lakes: a crust of dark plates broken by bright cracks, hottest along the shore.
  float lakeWidth=min(0.12,0.02+0.25/pxPerCell);
  float lakeEdge=0.2+latticeFbm(n+3.0,160.0,3,0.6,footprint)*0.06;
  float lake=area.r>0.02?smoothstep(lakeEdge-lakeWidth,lakeEdge+lakeWidth,area.r):0.0;
  if(lake>0.0) {
    float plates=${f((512 / Math.PI) * 1.2)};
    // Plate cells per pixel.
    float platePx=plates*footprint;
    float resolved=1.0-smoothstep(0.2,0.5,platePx);
    float crack=0.12;
    float plateHeat=0.18;
    if(resolved>0.0) {
      vec3 cell;
      vec3 drift=vec3(sin(uNightTime*${f((Math.PI * 2) / 600)}),cos(uNightTime*${f((Math.PI * 2) / 600)}),0.0)*0.08;
      vec2 v=voronoi(n*plates+drift+11.0,cell);
      float width=max(0.05,platePx*1.2);
      float edge=(1.0-smoothstep(0.0,width,v.y-v.x))*min(1.0,0.05/width*2.4);
      float flicker=0.75+0.25*sin(uNightTime*${f((Math.PI * 2) / 40)}+forgeHash(cell)*6.2832);
      crack=mix(crack,edge*flicker,resolved);
      plateHeat=mix(plateHeat,0.08+0.22*forgeHash(cell+3.0),resolved);
    }
    // The shore stays molten where the crust grinds against it.
    float rim=(1.0-smoothstep(0.0,0.12+0.1/pxPerCell,area.r-lakeEdge))*smoothstep(0.35,0.65,terrainNoise(n*140.0+2.0));
    float lakeHeat=max(mix(plateHeat,0.82,crack),0.7*rim);
    light+=lavaRamp(lakeHeat)*lavaIntensity(lakeHeat)*lake;
  }
  // Active flow fields: dark crust split by incandescent cracks, glowing hottest
  // round the vents. Unresolved cracks fade to their mean light.
  float field=area.a;
  if(field>0.004) {
    float cracks=0.14;
    float crackPx=480.0*footprint;
    float resolved=1.0-smoothstep(0.15,0.45,crackPx);
    if(resolved>0.0) {
      float ridge=1.0-abs(terrainNoise(n*480.0+field*0.6+7.0)*2.0-1.0);
      float flicker=0.8+0.2*sin(uNightTime*${f((Math.PI * 2) / 45)}+terrainNoise(n*60.0)*12.0);
      cracks=mix(cracks,smoothstep(0.9,1.0,ridge)*flicker,resolved);
    }
    float fieldHeat=0.25+0.55*field;
    light+=lavaRamp(fieldHeat)*lavaIntensity(fieldHeat)*field*(0.2+cracks*2.0);
  }
  // By day: black basalt fields, blacker over the channels, their levees and the lake crust.
  float basaltCover=max(max(area.g*0.85,lake),max(max(lines.z*lineWeight,channel),field)*0.95);
  float weathered=smoothstep(0.3,0.7,terrainNoise(n*90.0+5.0))*0.35;
  vec3 basalt=mix(vec3(0.03,0.027,0.025),land*0.45,weathered*(1.0-lines.z*lineWeight));
  return mix(land,basalt,basaltCover*uLava);
}
`

/** Lava light into the frame: dull red cores by day, full glow by night, a halo, and underlit cloud and dust. */
export const lavaEmission = /* glsl */ `
  if(uLava>0.0) {
    float lavaNight=nightSide(sunDot);
    vec3 warm=lavaRamp(0.3);
    // The ground around bright flows is lit by them; cloud and dust overhead glow from below.
    vec4 nearArea=lavaAreaBlur(uv,1.5),farArea=lavaAreaBlur(uv,4.0);
    float near=nearArea.b+nearArea.a*0.15,far=farArea.b+farArea.a*0.1;
    float veil=cloudOpacity*edge;
    // In daylight only the cores show, as a dull red against the sunlit basalt.
    vec3 dull=lavaRamp(0.4)*dot(lavaLight,vec3(0.3,0.5,0.2))*0.3;
    vec3 ground=mix(dull,lavaLight,lavaNight)*coast+warm*near*0.45*lavaNight*coast;
    vec3 under=warm*far*1.2*lavaNight*min(1.0,veil+dust*0.6);
    gl_FragColor.rgb+=(ground*(1.0-veil*0.8)*(1.0-dust*0.35)+under)*uLava*3.0;
  }
`
