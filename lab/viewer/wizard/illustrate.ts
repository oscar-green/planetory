import {
  createBlueprint,
  resolveWorld,
  type Blueprint,
  type BlueprintGrid,
  type BlueprintStorm,
  type GasBlueprint,
  type StarBlueprint,
  type SolidPreview,
  type WorldDescription,
} from 'planetory'
import { bandValues, type GasRecipe } from './fields.js'

/*
 * The wizard's illustrations: cheap seeded stand-ins for every layer, built
 * on the page in a few milliseconds from the world's settings alone. They
 * look like a planet with these choices; they are not the planet the
 * renderer generates. Land is warped value noise cut at a sea level that
 * gives the chosen share of land, plates are warped cells around seeded
 * centres, the climate follows latitude, height and the warmth and wetness
 * settings, and a gas giant's bands are stripes per its band count,
 * contrast and turbulence around its own storms. Everything is on one
 * 256 x 128 grid.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2
export const ILLUSTRATION_W = 256,
  ILLUSTRATION_H = 128
const W = ILLUSTRATION_W,
  H = ILLUSTRATION_H
type Resolved = ReturnType<typeof resolveWorld>

/** A small seeded stream. */
function stream(seed: number) {
  let s = (seed ^ 0x2c1b3c6d) >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}
const dirOf = (lon: number, lat: number): V3 => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const grid = (channels = 1): BlueprintGrid => ({ width: W, height: H, channels, data: new Float32Array(W * H * channels) })

/** Value noise in 3D (lattice hashes, smoothstep blend), about -1 to 1. */
function valueNoise(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ seed
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1
  }
  return (x: number, y: number, z: number) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      zi = Math.floor(z)
    const fx = x - xi,
      fy = y - yi,
      fz = z - zi
    const u = fx * fx * (3 - 2 * fx),
      v = fy * fy * (3 - 2 * fy),
      w = fz * fz * (3 - 2 * fz)
    const a = hash(xi, yi, zi) + (hash(xi + 1, yi, zi) - hash(xi, yi, zi)) * u,
      b = hash(xi, yi + 1, zi) + (hash(xi + 1, yi + 1, zi) - hash(xi, yi + 1, zi)) * u,
      c = hash(xi, yi, zi + 1) + (hash(xi + 1, yi, zi + 1) - hash(xi, yi, zi + 1)) * u,
      d = hash(xi, yi + 1, zi + 1) + (hash(xi + 1, yi + 1, zi + 1) - hash(xi, yi + 1, zi + 1)) * u
    const e = a + (b - a) * v,
      f = c + (d - c) * v
    return e + (f - e) * w
  }
}
function fbm(noise: (x: number, y: number, z: number) => number, x: number, y: number, z: number, octaves: number) {
  let sum = 0,
    amp = 0.5,
    f = 1
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f + o * 17.3, y * f, z * f)
    amp *= 0.5
    f *= 2.03
  }
  return sum
}

/* --------------------------------------------------------------- land --- */

/** The raw land noise of one terrain, its warp per texel, and its texels ordered from low to high with their area. */
type Relief = {
  raw: Float32Array
  warp: Float32Array
  area: Float32Array
  low: number
  high: number
  histogram: Float64Array
  total: number
}
const BINS = 2048
const reliefs = new Map<string, Relief>()
function reliefOf(seed: number, scale: number, warpAmount: number): Relief {
  const key = reliefKey({ seed, scale, warp: warpAmount })
  const hit = reliefs.get(key)
  if (hit) return hit
  const n = valueNoise(seed | 0),
    nx = valueNoise((seed ^ 0x68e31da4) | 0),
    ny = valueNoise((seed ^ 0x1b56c4e9) | 0),
    nz = valueNoise((seed ^ 0x7feb352d) | 0)
  // The broad shapes (four warped octaves) on a half grid, smoothed up, then one fine octave per texel.
  const w2 = W / 2,
    h2 = H / 2
  const coarse = new Float32Array(w2 * h2),
    coarseWarp = new Float32Array(w2 * h2 * 3)
  const f = 0.55 * scale,
    k = 0.6 + 2.4 * warpAmount
  for (let y = 0; y < h2; y++) {
    const lat = ((y + 0.5) / h2 - 0.5) * Math.PI
    for (let x = 0; x < w2; x++) {
      const p = dirOf(((x + 0.5) / w2 - 0.5) * TAU, lat)
      const i = y * w2 + x
      const sx = p[0] * f,
        sy = p[1] * f,
        sz = p[2] * f
      const wx = fbm(nx, sx * 0.8, sy * 0.8, sz * 0.8, 2),
        wy = fbm(ny, sx * 0.8, sy * 0.8, sz * 0.8, 2),
        wz = fbm(nz, sx * 0.8, sy * 0.8, sz * 0.8, 2)
      coarseWarp[i * 3] = wx
      coarseWarp[i * 3 + 1] = wy
      coarseWarp[i * 3 + 2] = wz
      coarse[i] = fbm(n, sx + k * wx, sy + k * wy, sz + k * wz, 4)
    }
  }
  const raw = new Float32Array(W * H),
    warp = new Float32Array(W * H * 3),
    area = new Float32Array(W * H)
  let total = 0
  const fine = 0.5 ** 4
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI
    const fy = Math.max(0, Math.min(h2 - 1.0001, (y + 0.5) / 2 - 0.5)),
      y0 = Math.floor(fy),
      ty = fy - y0
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const fx = (x + 0.5) / 2 - 0.5,
        x0 = Math.floor(fx),
        tx = fx - x0
      const xa = (x0 + w2) % w2,
        xb = (x0 + 1) % w2
      const c00 = y0 * w2 + xa,
        c10 = y0 * w2 + xb,
        c01 = (y0 + 1) * w2 + xa,
        c11 = (y0 + 1) * w2 + xb
      const at = (a: Float32Array, s: number, o: number) =>
        (a[c00 * s + o] * (1 - tx) + a[c10 * s + o] * tx) * (1 - ty) + (a[c01 * s + o] * (1 - tx) + a[c11 * s + o] * tx) * ty
      const wx = at(coarseWarp, 3, 0),
        wy = at(coarseWarp, 3, 1),
        wz = at(coarseWarp, 3, 2)
      warp[i * 3] = wx
      warp[i * 3 + 1] = wy
      warp[i * 3 + 2] = wz
      const p = dirOf(((x + 0.5) / W - 0.5) * TAU, lat)
      const q = f * 16.5
      raw[i] = at(coarse, 1, 0) + fine * n(p[0] * q + k * wx * 8 + 70, p[1] * q + k * wy * 8, p[2] * q + k * wz * 8)
      area[i] = Math.cos(lat)
      total += area[i]
    }
  }
  // Area per level, to find the sea level that leaves a share of land.
  let low = Infinity,
    high = -Infinity
  for (const v of raw) {
    if (v < low) low = v
    if (v > high) high = v
  }
  const histogram = new Float64Array(BINS)
  for (let i = 0; i < raw.length; i++) histogram[Math.min(BINS - 1, Math.floor(((raw[i] - low) / (high - low)) * BINS))] += area[i]
  const relief = { raw, warp, area, low, high, histogram, total }
  reliefs.set(key, relief)
  if (reliefs.size > 12) reliefs.delete(reliefs.keys().next().value!)
  return relief
}
/** The share of the surface above the sea for a sea level setting: lower seas, more land. */
export const landShareOf = (sea: number) => Math.min(0.97, Math.max(0.03, 0.95 - 1.15 * sea))

/** Height on the grid with the sea at `sea` and the chosen share of land above it (by area), land rising to 1. */
function heightOf(relief: Relief, sea: number) {
  const { raw, low, high, histogram, total } = relief
  const below = (1 - landShareOf(sea)) * total
  let sum = 0,
    k = 0
  while (k < BINS - 1 && sum + histogram[k] < below) sum += histogram[k++]
  const level = low + ((k + (below - sum) / Math.max(1e-9, histogram[k])) / BINS) * (high - low)
  const height = grid()
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]
    height.data[i] =
      v >= level
        ? sea + (1 - sea) * ((v - level) / Math.max(1e-6, high - level)) ** 0.8
        : sea * (1 - ((level - v) / Math.max(1e-6, level - low)) ** 0.7)
  }
  return height
}

/* ------------------------------------------------------------- plates --- */

function platesOf(seed: number, count: number, relief: Relief, height: BlueprintGrid, sea: number): SolidPreview['plates'] {
  const centre = new Float32Array(count * 3),
    spin = new Float32Array(count * 3),
    continental = new Uint8Array(count)
  for (let p = 0; p < count; p++) {
    // One stream per plate, so another plate count keeps the plates both have.
    const random = stream((seed + Math.imul(p + 1, 0x9e3779b9)) >>> 0)
    const z = random() * 2 - 1,
      a = random() * TAU,
      r = Math.sqrt(1 - z * z)
    centre.set([r * Math.cos(a), z, r * Math.sin(a)], p * 3)
    const sz = random() * 2 - 1,
      sa = random() * TAU,
      sr = Math.sqrt(1 - sz * sz),
      speed = 0.3 + random() * 0.7
    spin.set([sr * Math.cos(sa) * speed, sz * speed, sr * Math.sin(sa) * speed], p * 3)
  }
  const owner = new Uint8Array(W * H)
  const land = new Float32Array(count),
    size = new Float32Array(count)
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const q = dirOf(((x + 0.5) / W - 0.5) * TAU, lat)
      const qx = q[0] + 0.22 * relief.warp[i * 3],
        qy = q[1] + 0.22 * relief.warp[i * 3 + 1],
        qz = q[2] + 0.22 * relief.warp[i * 3 + 2]
      let best = 0,
        most = -Infinity
      for (let p = 0; p < count; p++) {
        const d = qx * centre[p * 3] + qy * centre[p * 3 + 1] + qz * centre[p * 3 + 2]
        if (d > most) {
          most = d
          best = p
        }
      }
      owner[i] = best
      size[best] += relief.area[i]
      if (height.data[i] > sea) land[best] += relief.area[i]
    }
  }
  for (let p = 0; p < count; p++) continental[p] = land[p] > size[p] * 0.35 ? 1 : 0
  const none = { points: new Float32Array(0), values: new Float32Array(0), starts: Uint32Array.of(0), tags: new Float32Array(0) }
  return { count, centre, spin, continental, owner, outlines: none, edges: { convergent: 0, divergent: 0, transform: 0 } }
}

/* ------------------------------------------------------------ climate --- */

function climateOf(r: Resolved, relief: Relief, height: BlueprintGrid, sea: number): SolidPreview['climate'] {
  const body = r.body as { climate: { seed: number; warmth: number; wetness: number; latitudeCooling: number; lapse: number } }
  const { warmth, wetness, latitudeCooling, lapse } = body.climate
  const look = r.style.look
  const temperature = grid(),
    moisture = grid(),
    biomes = grid(7),
    seaIce = grid()
  const noise = valueNoise((body.climate.seed ^ 0x3c6ef372) | 0)
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI,
      s = Math.sin(lat),
      a = Math.abs(lat)
    const belt = Math.exp(-((lat / 0.28) ** 2)) + 0.7 * Math.exp(-(((a - 0.95) / 0.25) ** 2)) - 0.55 * Math.exp(-(((a - 0.48) / 0.17) ** 2))
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const p = dirOf(((x + 0.5) / W - 0.5) * TAU, lat)
      const h = height.data[i],
        alt = h > sea ? (h - sea) / (1 - sea) : 0
      const wobble = noise(p[0] * 3, p[1] * 3, p[2] * 3)
      const t = clamp01(
        0.12 + 0.62 * warmth - 0.6 * latitudeCooling * s * s - 0.45 * lapse * alt + 0.06 * wobble + 0.04 * relief.warp[i * 3],
      )
      const m = clamp01(wetness * (0.62 + 0.5 * belt) + 0.16 * noise(p[0] * 4 + 9, p[1] * 4, p[2] * 4) - 0.18 * alt)
      temperature.data[i] = t
      moisture.data[i] = m
      if (h <= sea) {
        if (t < 0.1 + 0.08 * look.glacial) seaIce.data[i] = 1
        continue
      }
      // Biomes by rules taken in turn (snow, tundra, rock, desert, grass, jungle, forest), each
      // soft near its threshold, so a change moves a biome's edge across the land instead of
      // switching every texel at once.
      let rest = 1
      const take = (k: number, margin: number) => {
        const p = 1 / (1 + Math.exp(-margin / 0.035))
        biomes.data[i * 7 + k] += rest * p
        rest *= 1 - p
      }
      take(0, 0.12 + 0.08 * look.glacial - t)
      take(1, 0.25 - t)
      take(2, alt - 0.62)
      if (look.vegetation < 0.5) {
        take(3, 0.55 - m)
        biomes.data[i * 7 + 2] += rest
        continue
      }
      take(3, 0.2 + 0.3 * look.desert - m)
      take(4, 0.42 - m)
      take(6, Math.min(t - 0.6, m - 0.58))
      biomes.data[i * 7 + 5] += rest
    }
  }
  return { temperature, moisture, biomes, seaIce }
}

/* ---------------------------------------------------------------- gas --- */

const gasSpeed = (y: number, bands: number) => {
  const phase = y * bands * Math.PI
  return 0.3 * Math.cos(phase) + 0.08 * Math.cos(phase * 0.47 + 1.8)
}
function gasIllustration(r: Resolved) {
  const body = r.body as {
    seed: number
    bands: number
    turbulence: number
    contrast: number
    storms: readonly { longitude: number; latitude: number; width: number; height: number; twist: number }[]
  }
  const { bands, turbulence, contrast } = body
  const storms: BlueprintStorm[] = body.storms.map(s => ({
    centre: dirOf(s.longitude, s.latitude),
    radius: Math.hypot(s.width, s.height) / Math.SQRT2,
    turn: s.twist >= 0 ? 1 : -1,
    strength: Math.abs(s.twist),
    kind: 'oval',
    size: { east: s.width, north: s.height },
  }))
  // A storm's local frame: east and north at its centre.
  const frames = body.storms.map(s => {
    const n = dirOf(s.longitude, s.latitude)
    const e: V3 = [-Math.sin(s.longitude), 0, Math.cos(s.longitude)]
    const u: V3 = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]]
    return { s, n, e, u }
  })
  const noise = valueNoise((body.seed ^ 0x2545f491) | 0)
  // The bands as a recipe (fields.ts bandValues): a swirl per texel and each storm's own shading,
  // so a change of bands, contrast or turbulence can move the stripes rather than fade them.
  const phase = new Float32Array(W * H),
    shade = new Float32Array(W * H)
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI
    for (let x = 0; x < W; x++) {
      const p = dirOf(((x + 0.5) / W - 0.5) * TAU, lat)
      phase[y * W + x] = turbulence * 1.6 * fbm(noise, p[0] * 2.5, p[1] * 2.5, p[2] * 2.5, 3)
      let v = 0
      for (const f of frames) {
        const facing = p[0] * f.n[0] + p[1] * f.n[1] + p[2] * f.n[2]
        if (facing < 0.5) continue
        const a = (p[0] * f.e[0] + p[1] * f.e[1] + p[2] * f.e[2]) / f.s.width,
          b = (p[0] * f.u[0] + p[1] * f.u[1] + p[2] * f.u[2]) / f.s.height
        const d2 = a * a + b * b
        v += 0.35 * Math.exp(-d2 * 1.5) * Math.cos(Math.sqrt(d2) * 3 + Math.sign(f.s.twist) * Math.atan2(b, a))
      }
      shade[y * W + x] = v
    }
  }
  const recipe: GasRecipe = { phase, shade, bands, contrast }
  const brightness = grid()
  bandValues(recipe, brightness.data)
  // Jets: runs of one sign of the zonal speed, from pole to pole.
  const jets: GasBlueprint['jets'] = []
  const steps = 512
  let start = -1,
    sign = Math.sign(gasSpeed(-1, bands)) || 1,
    peak = 0
  for (let k = 1; k <= steps; k++) {
    const yy = -1 + (2 * k) / steps
    const speed = gasSpeed(yy, bands)
    const s = Math.sign(speed) || sign
    if (s !== sign || k === steps) {
      jets.push({ south: Math.asin(start), north: Math.asin(yy), direction: sign as 1 | -1, speed: peak })
      start = yy
      sign = s
      peak = 0
    }
    peak = Math.max(peak, Math.abs(speed))
  }
  // Wind, 128 x 64: the jets, a turbulent meander, and each storm turning.
  const WW = 128,
    WH = 64
  const wind: BlueprintGrid = { width: WW, height: WH, channels: 2, data: new Float32Array(WW * WH * 2) }
  for (let y = 0; y < WH; y++) {
    const lat = ((y + 0.5) / WH - 0.5) * Math.PI
    for (let x = 0; x < WW; x++) {
      const lon = ((x + 0.5) / WW - 0.5) * TAU
      const p = dirOf(lon, lat)
      let east = gasSpeed(Math.sin(lat), bands) * Math.cos(lat),
        north = 0.08 * turbulence * noise(p[0] * 4 + 3, p[1] * 4, p[2] * 4)
      const e: V3 = [-Math.sin(lon), 0, Math.cos(lon)],
        nn: V3 = [-Math.sin(lat) * Math.cos(lon), Math.cos(lat), -Math.sin(lat) * Math.sin(lon)]
      for (const f of frames) {
        const facing = p[0] * f.n[0] + p[1] * f.n[1] + p[2] * f.n[2]
        if (facing < 0.5) continue
        const a = (p[0] * f.e[0] + p[1] * f.e[1] + p[2] * f.e[2]) / f.s.width,
          b = (p[0] * f.u[0] + p[1] * f.u[1] + p[2] * f.u[2]) / f.s.height
        const r2 = a * a + b * b,
          k = Math.sign(f.s.twist) * Math.exp(-r2) * 0.9
        east *= 1 - Math.exp(-r2 * 0.45) * 0.97
        north *= 1 - Math.exp(-r2 * 0.45) * 0.97
        // Turning about the centre: the tangent n x p.
        const t: V3 = [f.n[1] * p[2] - f.n[2] * p[1], f.n[2] * p[0] - f.n[0] * p[2], f.n[0] * p[1] - f.n[1] * p[0]]
        east += k * (t[0] * e[0] + t[1] * e[1] + t[2] * e[2])
        north += k * (t[0] * nn[0] + t[1] * nn[1] + t[2] * nn[2])
      }
      wind.data[(y * WW + x) * 2] = east
      wind.data[(y * WW + x) * 2 + 1] = north
    }
  }
  return { body: 'gas' as const, bands, turbulence, contrast, brightness, jets, storms, wind, recipe }
}

/* -------------------------------------------------------------- entry --- */

/** Placement, sun, air, moons and rings: the package's own (cheap) layout, over an empty surface. */
const commonPart = (world: WorldDescription) => createBlueprint(world, { reuse: { world, timings: {} } as unknown as Blueprint })

/**
 * A world's illustration in steps (each a few milliseconds, so a page can
 * spread them over frames): a solid world's land, plates and climate, or a
 * gas giant's whole blueprint.
 */
export function* illustrateSteps(world: WorldDescription): Generator<void, SolidPreview | GasBlueprint | StarBlueprint> {
  const r = resolveWorld(world)
  const common = commonPart(world)
  if (common.body === 'star') return common
  if ('bands' in r.body) return { ...common, ...gasIllustration(r) } as GasBlueprint
  const terrain = (r.body as { terrain: { seed: number; scale: number; sea: number; warp: number } }).terrain
  const cached = reliefs.has(reliefKey(terrain))
  const relief = reliefOf(terrain.seed, terrain.scale, terrain.warp)
  if (!cached) yield
  const sea = terrain.sea
  const height = heightOf(relief, sea)
  const count = world.plates ?? r.defaults.plates
  const plates = platesOf(terrain.seed ^ 0x51a7e5, count, relief, height, sea)
  yield
  return {
    ...common,
    body: 'solid',
    preview: true,
    seaLevel: sea,
    height,
    plates,
    climate: climateOf(r, relief, height, sea),
  } as SolidPreview
}
const reliefKey = (t: { seed: number; scale: number; warp: number }) => `${t.seed}|${t.scale}|${t.warp}`
