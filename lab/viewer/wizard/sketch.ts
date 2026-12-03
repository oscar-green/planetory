import {
  createBlueprint,
  resolveWorld,
  type Blueprint,
  type BlueprintGrid,
  type BlueprintStorm,
  type Polylines,
  type SolidBlueprint,
  type SolidPreview,
  type WorldDescription,
} from 'planetory'
import { artSteps, finish, stormLines, windLines, type Art } from './art.js'
import { cloudField, fieldsOf, type Fields } from './fields.js'
import { illustrateSteps } from './illustrate.js'
import { type Morpher, type Needs, type TracedLines } from './morph.js'

/*
 * The wizard draws a sketch of the world, not the renderer's data: the quick
 * preview (plates, climate and the 256 x 128 height, exactly as the planet
 * has them) plus cheap stand-ins for the expensive layers. Rivers run
 * downhill on the coarse height, the wind is three circulation cells with a
 * seeded meander and the storms' eddies, and the storms are seeded spots
 * whose number and size follow the storminess. Continents, plates, moons and
 * rings are the planet's own; rivers, wind, storms and clouds only look like
 * it. A sketch builds in about a quarter of a second, and a change of
 * weather, air, sun, axis or companions rebuilds it on the page in
 * milliseconds.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2
type Resolved = ReturnType<typeof resolveWorld>

export type Sketch = { blueprint: Blueprint; art: Art; fields: Fields; traced: TracedLines }

/** What the sketch's surface (everything but the weather) is built from. */
export function surfaceKey(r: Resolved) {
  const body = r.body as Record<string, unknown>
  if ('clouds' in body) {
    const { clouds, palette, ...rest } = body
    void clouds
    void palette
    return JSON.stringify(rest)
  }
  return JSON.stringify(body)
}
/** What a solid sketch's weather is built from. */
export function weatherKey(r: Resolved) {
  const body = r.body as { clouds?: unknown }
  return JSON.stringify([body.clouds ?? null, r.style.look.storminess])
}

/** A small seeded stream. */
function stream(seed: number) {
  let s = (seed ^ 0x2c1b3c6d) >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}
const dirOf = (lon: number, lat: number): V3 => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]

/**
 * Storms on fixed seeded spots: tropical cyclones and travelling lows near
 * 45° to 60°. Each spot has a storminess at which it starts; above it the
 * storm grows, so more storminess adds storms and swells the ones there, and
 * a storminess between two others gives storms between theirs.
 */
export function sketchStorms(seed: number, cover: number, storminess: number): BlueprintStorm[] {
  if (cover <= 0) return []
  const random = stream(seed ^ 0x51ed27)
  const out: BlueprintStorm[] = []
  const grow = (from: number) => Math.min(1, Math.max(0, (storminess - from) / 0.35))
  for (let i = 0; i < 8; i++) {
    const from = 0.15 + i * 0.27 + random() * 0.1,
      hemisphere = random() < 0.5 ? -1 : 1,
      lat = hemisphere * (0.2 + random() * 0.35),
      lon = random() * TAU,
      size = 0.11 + random() * 0.07
    const g = grow(from)
    if (g <= 0.01) continue
    out.push({
      centre: dirOf(lon, lat),
      radius: size * g * (0.6 + 0.4 * storminess),
      turn: hemisphere > 0 ? 1 : -1,
      strength: g,
      kind: 'cyclone',
    })
  }
  for (const hemisphere of [1, -1])
    for (let cell = 0; cell < 5; cell++) {
      const from = random() * 1.9,
        lon = ((cell + 0.2 + random() * 0.6) / 5) * TAU,
        lat = hemisphere * (0.78 + random() * 0.25),
        size = 0.12 + random() * 0.07
      const g = grow(from)
      if (g <= 0.01) continue
      out.push({
        centre: dirOf(lon, lat),
        radius: size * g * (0.7 + 0.3 * storminess),
        turn: hemisphere > 0 ? 1 : -1,
        strength: 0.6 * g,
        kind: 'low',
      })
    }
  return out
}

/**
 * Surface wind, 128 x 64 (east, north): easterly trades, westerlies and polar
 * easterlies, air drawn toward the equator and the 60° fronts, a seeded
 * meander, and every storm's eddy turning inward.
 */
export function sketchWind(seed: number, storms: BlueprintStorm[]): BlueprintGrid {
  const W = 128,
    H = 64
  const data = new Float32Array(W * H * 2)
  const random = stream(seed ^ 0x7a3f)
  const waves = Array.from({ length: 3 }, () => ({ k: 2 + Math.floor(random() * 4), phase: random() * TAU, a: 0.15 + random() * 0.15 }))
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI,
      a = Math.abs(lat),
      side = Math.sign(lat) || 1
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W - 0.5) * TAU
      let east = -Math.cos(4 * lat) * (0.35 + 0.65 * Math.cos(lat)),
        north = -side * 0.35 * Math.sin(3 * a)
      for (const w of waves) {
        east += w.a * Math.cos(w.k * lon + w.phase + a * 3) * Math.cos(lat)
        north += w.a * Math.sin(w.k * lon + w.phase + a * 3) * Math.cos(lat)
      }
      const p = dirOf(lon, lat)
      const e: V3 = [-Math.sin(lon), 0, Math.cos(lon)],
        n: V3 = [-Math.sin(lat) * Math.cos(lon), Math.cos(lat), -Math.sin(lat) * Math.sin(lon)]
      for (const s of storms) {
        const c = s.centre,
          d = Math.acos(Math.max(-1, Math.min(1, p[0] * c[0] + p[1] * c[1] + p[2] * c[2])))
        const r = Math.max(0.02, s.radius * 1.6)
        if (d > r * 3) continue
        const k = 2.2 * s.strength * (d / r) * Math.exp(-((d / r) ** 2))
        // Around the centre (turning with the storm) and a little inward.
        const t: V3 = [c[1] * p[2] - c[2] * p[1], c[2] * p[0] - c[0] * p[2], c[0] * p[1] - c[1] * p[0]]
        const tl = Math.hypot(t[0], t[1], t[2]) || 1
        const inward: V3 = [c[0] - p[0], c[1] - p[1], c[2] - p[2]]
        const il = Math.hypot(inward[0], inward[1], inward[2]) || 1
        const v = [0, 1, 2].map(j => (s.turn * t[j]) / tl + (0.45 * inward[j]) / il)
        east += k * (v[0] * e[0] + v[1] * e[1] + v[2] * e[2])
        north += k * (v[0] * n[0] + v[1] * n[1] + v[2] * n[2])
      }
      data[(y * W + x) * 2] = east
      data[(y * W + x) * 2 + 1] = north
    }
  }
  return { width: W, height: H, channels: 2, data }
}

/**
 * Rivers downhill on the coarse height. Water is routed by flooding inward
 * from the sea, lowest first, so every land texel drains along the path the
 * flood took to reach it: down slopes, and across basins (which fill into
 * lakes) to the sea. Each texel gathers rain (more where the climate is
 * wet); a river is drawn where enough has gathered, from where it starts to
 * the sea or to the river it joins. Values are the flow (0 to 1); lakes are
 * small rings in the basins a river crosses.
 */
export function sketchRivers(height: BlueprintGrid, sea: number, moisture: BlueprintGrid): { rivers: Polylines; lakes: Polylines } {
  const W = height.width,
    H = height.height,
    h = height.data
  const N = W * H
  const latOf = (y: number) => ((y + 0.5) / H - 0.5) * Math.PI
  const down = new Int32Array(N).fill(-1)
  const filled = new Float32Array(N)
  const seen = new Uint8Array(N)
  // A binary heap of texels by flood level.
  const heap: number[] = []
  const level = (i: number) => filled[i]
  const push = (i: number) => {
    heap.push(i)
    let k = heap.length - 1
    while (k > 0) {
      const p = (k - 1) >> 1
      if (level(heap[p]) <= level(heap[k])) break
      ;[heap[p], heap[k]] = [heap[k], heap[p]]
      k = p
    }
  }
  const pop = () => {
    const top = heap[0],
      last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let k = 0
      for (;;) {
        const a = k * 2 + 1,
          b = a + 1
        let m = k
        if (a < heap.length && level(heap[a]) < level(heap[m])) m = a
        if (b < heap.length && level(heap[b]) < level(heap[m])) m = b
        if (m === k) break
        ;[heap[m], heap[k]] = [heap[k], heap[m]]
        k = m
      }
    }
    return top
  }
  let lowest = 0
  for (let i = 0; i < N; i++) {
    if (h[i] < h[lowest]) lowest = i
    if (h[i] <= sea) {
      filled[i] = h[i]
      seen[i] = 1
      push(i)
    }
  }
  // A world without sea drains to its lowest point.
  if (!heap.length) {
    filled[lowest] = h[lowest]
    seen[lowest] = 1
    push(lowest)
  }
  const order: number[] = []
  while (heap.length) {
    const i = pop()
    if (h[i] > sea) order.push(i)
    const x = i % W,
      y = (i - x) / W
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy
      if (yy < 0 || yy >= H) continue
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const j = yy * W + ((x + dx + W) % W)
        if (seen[j]) continue
        seen[j] = 1
        filled[j] = Math.max(h[j], filled[i] + 1e-6)
        down[j] = i
        push(j)
      }
    }
  }
  // Rain gathers from the highest texels down.
  const flow = new Float32Array(N)
  for (const i of order) flow[i] = (0.25 + moisture.data[i]) * Math.cos(latOf((i - (i % W)) / W))
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k]
    if (down[i] >= 0 && h[down[i]] > sea) flow[down[i]] += flow[i]
  }
  const threshold = 14
  let most = threshold
  for (const i of order) most = Math.max(most, flow[i])
  const strength = (f: number) => Math.min(1, 0.2 + (0.8 * Math.log(f / threshold)) / Math.log(most / threshold))
  const isRiver = (i: number) => h[i] > sea && flow[i] >= threshold
  // A river starts where no river flows in.
  const fed = new Uint8Array(N)
  for (const i of order) if (isRiver(i) && down[i] >= 0) fed[down[i]] = 1
  const drawn = new Uint8Array(N)
  const points: number[] = [],
    values: number[] = [],
    starts = [0],
    tags: number[] = []
  const at = (i: number) => {
    const x = i % W,
      y = (i - x) / W
    return [((x + 0.5) / W - 0.5) * TAU, latOf(y)]
  }
  for (let k = order.length - 1; k >= 0; k--) {
    const s = order[k]
    if (!isRiver(s) || fed[s]) continue
    const path: number[] = []
    let i = s
    for (;;) {
      path.push(i)
      if (drawn[i]) break
      drawn[i] = 1
      const j = down[i]
      if (j < 0) break
      if (h[j] <= sea) {
        path.push(j)
        break
      }
      i = j
    }
    if (path.length < 3) continue
    // Corner cutting once, so the grid's steps read as a river.
    const raw = path.map(at)
    for (let n = 0; n < raw.length; n++) {
      const [lon, lat] = raw[n]
      const f = strength(Math.max(threshold, flow[path[n]]))
      if (n > 0) {
        const plat = raw[n - 1][1]
        let plon = raw[n - 1][0]
        if (lon - plon > Math.PI) plon += TAU
        if (plon - lon > Math.PI) plon -= TAU
        points.push((plon + lon) / 2, (plat + lat) / 2)
      } else points.push(lon, lat)
      values.push(f)
    }
    const [lastLon, lastLat] = raw[raw.length - 1]
    points.push(lastLon, lastLat)
    values.push(values[values.length - 1])
    starts.push(values.length)
    tags.push(0)
  }
  // Lakes: a ring at the bottom of each basin a river runs through.
  const lp: number[] = [],
    lv: number[] = [],
    ls = [0],
    lt: number[] = []
  for (const i of order) {
    if (!drawn[i] || filled[i] - h[i] < 0.004) continue
    const x = i % W,
      y = (i - x) / W
    let bottom = true
    for (let dy = -1; dy <= 1 && bottom; dy++)
      for (let dx = -1; dx <= 1 && bottom; dx++) {
        const yy = y + dy
        if ((dx || dy) && yy >= 0 && yy < H && h[yy * W + ((x + dx + W) % W)] < h[i]) bottom = false
      }
    if (!bottom) continue
    const [lon, lat] = at(i)
    const r = Math.min(0.03, 0.008 + 0.004 * Math.log(flow[i] / threshold + 1) + (filled[i] - h[i]) * 0.5)
    for (let k = 0; k <= 16; k++) {
      const t = (k / 16) * TAU
      lp.push(lon + (Math.cos(t) * r) / Math.max(0.2, Math.cos(lat)), lat + Math.sin(t) * r)
      lv.push(0)
    }
    ls.push(lv.length)
    lt.push(0)
  }
  const build = (p: number[], v: number[], s: number[], t: number[]): Polylines => ({
    points: Float32Array.from(p),
    values: Float32Array.from(v),
    starts: Uint32Array.from(s),
    tags: Float32Array.from(t),
  })
  return { rivers: build(points, values, starts, tags), lakes: build(lp, lv, ls, lt) }
}

/** The weather a solid sketch shows for these choices. */
export function sketchWeather(
  r: Resolved,
  cover = (r.body as { clouds: { coverage: number } }).clouds.coverage,
  storminess = r.style.look.storminess,
) {
  const seed = (r.body as { clouds: { seed: number } }).clouds.seed
  const storms = sketchStorms(seed, cover, storminess)
  return { cloudCover: cover, storminess, storms, wind: sketchWind(seed, storms) }
}

const noLines = (): Polylines => ({
  points: new Float32Array(0),
  values: new Float32Array(0),
  starts: Uint32Array.of(0),
  tags: new Float32Array(0),
})

/** A solid illustration with its rivers, lakes and weather. */
function* solidSketch(preview: SolidPreview, r: Resolved): Generator<void, SolidBlueprint> {
  let land = 0,
    all = 0
  const { width: W, height: H, data } = preview.height
  for (let y = 0; y < H; y++) {
    const w = Math.cos(((y + 0.5) / H - 0.5) * Math.PI)
    for (let x = 0; x < W; x++) {
      all += w
      if (data[y * W + x] > preview.seaLevel) land += w
    }
  }
  const drainage = sketchRivers(preview.height, preview.seaLevel, preview.climate.moisture)
  yield
  return { ...preview, landShare: land / all, coastline: noLines(), drainage, weather: sketchWeather(r) } as SolidBlueprint
}

/** The traced lines in parts, a few milliseconds each. */
const TRACE_PARTS: Needs[] = [
  { coast: true, relief: false, climate: false, bands: true, plates: true, clouds: true },
  { coast: false, relief: true, climate: true, bands: false, plates: false, clouds: false },
]
/**
 * A world's sketch in steps of a few milliseconds each, so the page can build
 * it between frames: the illustration (illustrate.ts), rivers and weather,
 * the line art, the fields, then the traced lines.
 */
export function* sketchSteps(world: WorldDescription, morpher: Morpher): Generator<void, Sketch> {
  const r = resolveWorld(world)
  const preview = yield* illustrateSteps(world)
  yield
  const blueprint = preview.body === 'solid' ? yield* solidSketch(preview, r) : preview
  yield
  const art = yield* artSteps(blueprint)
  yield
  const fields = fieldsOf(blueprint)
  yield
  const traced: TracedLines = {}
  for (const needs of TRACE_PARTS) {
    Object.assign(traced, morpher.trace(fields, needs))
    yield
  }
  return { blueprint, art, fields, traced }
}
/** A world's sketch at once. */
export function buildSketch(world: WorldDescription, morpher: Morpher): Sketch {
  return finish(sketchSteps(world, morpher))
}

/**
 * Another world's sketch from this one, in milliseconds, when only weather,
 * air, sun, axis or companions differ; undefined when the surface differs.
 */
export function reuseSketch(from: Sketch, world: WorldDescription): Sketch | undefined {
  const a = resolveWorld(from.blueprint.world),
    b = resolveWorld(world)
  if (surfaceKey(a) !== surfaceKey(b) || a.body.seed !== b.body.seed) return undefined
  // createBlueprint with a reuse of the same world takes the surface over and computes the rest.
  const blueprint = createBlueprint(world, { reuse: { ...from.blueprint, world } as Blueprint }) as Blueprint
  if (blueprint.body !== 'solid' || weatherKey(a) === weatherKey(b)) return { ...from, blueprint }
  const weather = sketchWeather(b)
  const solid = { ...blueprint, weather } as SolidBlueprint
  const art = { ...(from.art as Extract<Art, { body: 'solid' }>), wind: windLines(weather.wind), storms: stormLines(weather.storms) }
  const fields = { ...(from.fields as Extract<Fields, { body: 'solid' }>), clouds: cloudField(solid) }
  return { blueprint: solid, art, fields, traced: from.traced }
}
