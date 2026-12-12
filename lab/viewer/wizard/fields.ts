import { sampleGrid, type BlueprintGrid, type BlueprintPreview, type GasBlueprint, type SolidBlueprint, type SolidPreview } from 'planetory'

/*
 * The fields a drawing is traced from, on fixed grids, so two worlds can be
 * blended texel by texel and retraced while a choice changes them. Built in
 * the worker next to the line art; plain typed arrays, no DOM.
 */

/** The coastline grid (the blueprint's height grid) and the coarse grid of everything else. */
export const COAST_W = 512,
  COAST_H = 256,
  GRID_W = 256,
  GRID_H = 128
export const BIOME_COUNT = 7
/** Cloud streaks sit on one fixed spiral of points, the same for every world, so two worlds' clouds blend point by point. */
export const CLOUD_N = 6000
const TAU = Math.PI * 2
export const CLOUD_POINTS = (() => {
  const xyz = new Float32Array(CLOUD_N * 3)
  for (let i = 0; i < CLOUD_N; i++) {
    const y = 1 - ((i + 0.5) / CLOUD_N) * 2,
      r = Math.sqrt(1 - y * y),
      t = i * 2.399963229728653
    xyz[i * 3] = r * Math.cos(t)
    xyz[i * 3 + 1] = y
    xyz[i * 3 + 2] = r * Math.sin(t)
  }
  return xyz
})()

/** Plates as numbers: count, centres and spins (3 per plate), and how continental each is (0 or 1, blended between). */
export type PlateInfo = { count: number; masks: Float32Array; centre: Float32Array; spin: Float32Array; continental: Float32Array }
/**
 * Where clouds gather: a potential per cloud point (convergence of the wind,
 * the storms, the climate's cloud belts and a seeded texture; unit spread),
 * the wind direction there, and the potential's quantiles (101 levels), so a
 * cover of c draws the points above quantile 1 - c.
 */
export type CloudField = { potential: Float32Array; dir: Float32Array; quantiles: Float32Array }

export type SolidFields = {
  body: 'solid'
  /** Height of the highest land above the sea, in height units (contour levels are fractions of it). */
  span: number
  /** Height minus sea level, COAST_W x COAST_H: the coast is its zero line. */
  coast: Float32Array
  /** Smoothed height minus sea level, GRID_W x GRID_H: contours and depth lines. */
  relief: Float32Array
  /** Smoothed temperature, GRID_W x GRID_H: isotherms. */
  temperature: Float32Array
  /** Biome weights, BIOME_COUNT per texel, and frozen sea, GRID_W x GRID_H. */
  biomes: Float32Array
  seaIce: Float32Array
  /** Each plate's region, softened, GRID_W x GRID_H per plate in plate order: its outline is the 0.5 line. */
  plates: PlateInfo
  /** Clouds, once the weather is known (a preview has none). */
  clouds?: CloudField
}
/**
 * An illustrated giant's bands (illustrate.ts) as a recipe on the GRID_W x GRID_H grid: a
 * swirl added to each texel's band phase and the storms' shading added to its brightness.
 * Two recipes blend number by number, so stripes compress, sharpen and twist in place.
 */
export type GasRecipe = { phase: Float32Array; shade: Float32Array; bands: number; contrast: number }
export type GasFields = {
  body: 'gas'
  recipe?: GasRecipe
  /** Smoothed cloud-top brightness, COAST_W x COAST_H, and the four band-edge levels (quantiles 0.2 to 0.8). */
  brightness: Float32Array
  levels: number[]
}
export type Fields = SolidFields | GasFields | { body: 'star' }

/** Box blur over 3 x 3 texels, `passes` times; longitude wraps, latitude clamps. */
export function blur(source: BlueprintGrid, passes: number): BlueprintGrid {
  const { width: w, height: h } = source
  let a = Float32Array.from(source.data)
  const row = new Float32Array(a.length)
  let out = new Float32Array(a.length)
  for (let p = 0; p < passes; p++) {
    // Across (three texels, wrapping), then down (the rows there are, averaged).
    for (let y = 0; y < h; y++) {
      const o = y * w
      for (let x = 1; x < w - 1; x++) row[o + x] = a[o + x - 1] + a[o + x] + a[o + x + 1]
      row[o] = a[o + w - 1] + a[o] + a[o + 1]
      row[o + w - 1] = a[o + w - 2] + a[o + w - 1] + a[o]
    }
    for (let y = 0; y < h; y++) {
      const up = y > 0 ? -w : 0,
        down = y < h - 1 ? w : 0
      const n = 3 * (1 + (up ? 1 : 0) + (down ? 1 : 0))
      for (let x = 0, i = y * w; x < w; x++, i++) out[i] = (row[i] + (up ? row[i + up] : 0) + (down ? row[i + down] : 0)) / n
    }
    ;[a, out] = [out, a]
  }
  return { width: w, height: h, channels: 1, data: a }
}

/** Halve a grid by averaging 2 x 2 texels. */
export function halve(data: Float32Array, w: number, h: number) {
  const out = new Float32Array((w / 2) * (h / 2))
  for (let y = 0; y < h / 2; y++)
    for (let x = 0; x < w / 2; x++)
      out[y * (w / 2) + x] =
        (data[2 * y * w + 2 * x] + data[2 * y * w + 2 * x + 1] + data[(2 * y + 1) * w + 2 * x] + data[(2 * y + 1) * w + 2 * x + 1]) / 4
  return out
}
/** Double a grid bilinearly, texel centres to texel centres; longitude wraps. */
function double(data: Float32Array, w: number, h: number, out: Float32Array = new Float32Array(w * 2 * h * 2)) {
  const W = w * 2,
    H = h * 2
  for (let y = 0; y < H; y++) {
    const fy = Math.max(0, Math.min(h - 1.0001, (y + 0.5) / 2 - 0.5)),
      y0 = Math.floor(fy),
      ty = fy - y0
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / 2 - 0.5,
        x0 = Math.floor(fx),
        tx = fx - x0
      const a = (xx: number, yy: number) => data[yy * w + (((xx % w) + w) % w)]
      out[y * W + x] = (a(x0, y0) * (1 - tx) + a(x0 + 1, y0) * tx) * (1 - ty) + (a(x0, y0 + 1) * (1 - tx) + a(x0 + 1, y0 + 1) * tx) * ty
    }
  }
  return out
}
const minus = (data: Float32Array, sea: number) => data.map(v => v - sea)

/** Fields of a solid blueprint, or of a preview or sketch (whose elevation is only on the coarse grid). */
export function solidFields(b: SolidBlueprint | SolidPreview): SolidFields {
  const sea = b.seaLevel
  const preview = 'preview' in b
  const coast = preview ? double(minus(b.height.data, sea), GRID_W, GRID_H) : minus(b.height.data, sea)
  const relief = preview ? minus(blur(b.height, 1).data, sea) : minus(halve(blur(b.height, 2).data, COAST_W, COAST_H), sea)
  const P = b.plates.count
  return {
    body: 'solid',
    span: 1 - sea,
    coast,
    relief,
    temperature: blur(b.climate.temperature, 2).data,
    biomes: Float32Array.from(b.climate.biomes.data),
    seaIce: Float32Array.from(b.climate.seaIce.data),
    plates: {
      ...plateMasks(b.plates.owner, P),
      centre: Float32Array.from(b.plates.centre),
      spin: Float32Array.from(b.plates.spin),
      continental: Float32Array.from(b.plates.continental),
    },
    clouds: 'weather' in b ? cloudField(b) : undefined,
  }
}

/** Softened membership of each plate, from the owner grid. */
function plateMasks(owner: Uint8Array, count: number) {
  const size = GRID_W * GRID_H
  const masks = new Float32Array(size * count)
  const one: BlueprintGrid = { width: GRID_W, height: GRID_H, channels: 1, data: new Float32Array(size) }
  for (let p = 0; p < count; p++) {
    for (let i = 0; i < size; i++) one.data[i] = owner[i] === p ? 1 : 0
    masks.set(blur(one, 1).data, p * size)
  }
  return { count, masks }
}

/** A small seeded random stream (the world's seed decides the cloud texture). */
function stream(seed: number) {
  let s = (seed ^ 0x5bd1e995) >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}
/** Standardise in place: mean 0, spread 1. */
function standard(a: Float32Array) {
  let m = 0
  for (const v of a) m += v
  m /= a.length
  let q = 0
  for (const v of a) q += (v - m) ** 2
  const sd = Math.sqrt(q / a.length) || 1
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - m) / sd
  return a
}

/**
 * Where clouds gather on a solid world, from its weather: air rising where
 * the wind converges, around every storm, in the climate's belts (the
 * equator and the storm tracks near 50°, not the dry subtropics), with a
 * seeded texture so it reads as cloud. Schematic: the rendered cloud deck is
 * simulated on the GPU and is not this.
 */
export function cloudField(b: SolidBlueprint): CloudField {
  const wind = b.weather.wind
  const W = wind.width,
    H = wind.height
  // Divergence of the wind on its grid: (du/dlon + d(v cos lat)/dlat) / cos lat.
  const div: BlueprintGrid = { width: W, height: H, channels: 1, data: new Float32Array(W * H) }
  const latOf = (y: number) => ((y + 0.5) / H - 0.5) * Math.PI
  for (let y = 0; y < H; y++) {
    const c = Math.max(0.08, Math.cos(latOf(y)))
    for (let x = 0; x < W; x++) {
      const u = (xx: number) => wind.data[(y * W + ((xx + W) % W)) * 2]
      const v = (yy: number) => {
        const k = Math.max(0, Math.min(H - 1, yy))
        return wind.data[(k * W + x) * 2 + 1] * Math.cos(latOf(k))
      }
      const dLon = TAU / W,
        dLat = Math.PI / H
      div.data[y * W + x] = ((u(x + 1) - u(x - 1)) / (2 * dLon) + (v(y + 1) - v(y - 1)) / (2 * dLat)) / c
    }
  }
  const soft = blur(div, 2)
  const convergence = new Float32Array(CLOUD_N),
    storms = new Float32Array(CLOUD_N),
    belts = new Float32Array(CLOUD_N),
    texture = new Float32Array(CLOUD_N),
    dir = new Float32Array(CLOUD_N * 3)
  const random = stream(b.seed)
  const waves = Array.from({ length: 10 }, () => {
    const z = random() * 2 - 1,
      a = random() * TAU,
      r = Math.sqrt(1 - z * z),
      k = 5 + random() * 9
    return { k: [r * Math.cos(a) * k, z * k, r * Math.sin(a) * k], phase: random() * TAU }
  })
  for (let i = 0; i < CLOUD_N; i++) {
    const p: [number, number, number] = [CLOUD_POINTS[i * 3], CLOUD_POINTS[i * 3 + 1], CLOUD_POINTS[i * 3 + 2]]
    const lon = Math.atan2(p[2], p[0]),
      lat = Math.asin(Math.max(-1, Math.min(1, p[1])))
    convergence[i] = -sampleGrid(soft, p)
    let near = 0
    for (const s of b.weather.storms) {
      const d = Math.acos(Math.max(-1, Math.min(1, p[0] * s.centre[0] + p[1] * s.centre[1] + p[2] * s.centre[2])))
      near += s.strength * Math.exp(-((d / (s.radius * 1.4)) ** 2))
    }
    storms[i] = near
    const a = Math.abs(lat)
    belts[i] = Math.exp(-((lat / 0.16) ** 2)) + 0.8 * Math.exp(-(((a - 0.87) / 0.22) ** 2)) - 0.6 * Math.exp(-(((a - 0.45) / 0.14) ** 2))
    let t = 0
    for (const w of waves) t += Math.sin(w.k[0] * p[0] + w.k[1] * p[1] + w.k[2] * p[2] + w.phase)
    texture[i] = t
    // The wind along the surface here, as a unit tangent (east where it is calm).
    const east = sampleGrid(wind, p, 0),
      north = sampleGrid(wind, p, 1)
    const e = [-Math.sin(lon), 0, Math.cos(lon)],
      n = [-Math.sin(lat) * Math.cos(lon), Math.cos(lat), -Math.sin(lat) * Math.sin(lon)]
    let dx = e[0] * east + n[0] * north,
      dy = e[1] * east + n[1] * north,
      dz = e[2] * east + n[2] * north
    const l = Math.hypot(dx, dy, dz)
    if (l < 1e-6) [dx, dy, dz] = e
    else [dx, dy, dz] = [dx / l, dy / l, dz / l]
    dir[i * 3] = dx
    dir[i * 3 + 1] = dy
    dir[i * 3 + 2] = dz
  }
  standard(convergence)
  standard(storms)
  standard(belts)
  standard(texture)
  const potential = new Float32Array(CLOUD_N)
  for (let i = 0; i < CLOUD_N; i++) potential[i] = 0.8 * convergence[i] + 1.1 * storms[i] + 0.7 * belts[i] + 0.55 * texture[i]
  standard(potential)
  return { potential, dir, quantiles: cloudQuantiles(potential) }
}
/** The potential's quantiles 0, 0.01 … 1. */
export function cloudQuantiles(potential: Float32Array) {
  const sorted = Float32Array.from(potential).sort()
  return Float32Array.from({ length: 101 }, (_, k) => sorted[Math.min(sorted.length - 1, Math.floor((k / 100) * sorted.length))])
}
/**
 * The potential above which a cover of `cover` (0 to 1) is cloud. The share
 * drawn is stretched (clear skies keep a few wisps, overcast closes in) so
 * that the wizard's cover choices read at a glance.
 */
export function cloudLevel(quantiles: Float32Array, cover: number) {
  const share = Math.max(0, Math.min(1, 1.25 * cover - 0.07))
  const f = (1 - share) * 100,
    k = Math.min(99, Math.floor(f)),
    t = f - k
  return quantiles[k] * (1 - t) + quantiles[k + 1] * t
}

/** The quantile levels the band edges are traced at. */
export function bandLevels(brightness: Float32Array) {
  const sorted = Float32Array.from(brightness).sort()
  return [0.2, 0.4, 0.6, 0.8].map(f => sorted[Math.floor(sorted.length * f)])
}

/** A recipe's brightness per texel (0 to 1). */
export function bandValues(r: GasRecipe, out: Float32Array = new Float32Array(GRID_W * GRID_H)) {
  for (let y = 0; y < GRID_H; y++) {
    const turn = Math.sin(((y + 0.5) / GRID_H - 0.5) * Math.PI) * r.bands * Math.PI
    for (let x = 0, i = y * GRID_W; x < GRID_W; x++, i++) {
      const phase = turn + r.phase[i]
      const v = 0.5 + 0.32 * r.contrast * (0.75 * Math.cos(phase) + 0.25 * Math.cos(phase * 0.47 + 1.8)) + r.shade[i]
      out[i] = v < 0 ? 0 : v > 1 ? 1 : v
    }
  }
  return out
}
/** A recipe's brightness field: softened, on the coast grid. */
export function bandField(r: GasRecipe, out?: Float32Array) {
  return double(blur({ width: GRID_W, height: GRID_H, channels: 1, data: bandValues(r) }, 1).data, GRID_W, GRID_H, out)
}

export function gasFields(b: GasBlueprint): GasFields {
  const recipe = (b as GasBlueprint & { recipe?: GasRecipe }).recipe
  if (recipe) {
    const brightness = bandField(recipe)
    return { body: 'gas', recipe, brightness, levels: bandLevels(brightness) }
  }
  const coarse = b.brightness.width < COAST_W
  const soft = blur(b.brightness, 1).data
  const brightness = coarse ? double(soft, b.brightness.width, b.brightness.height) : soft
  return { body: 'gas', brightness, levels: bandLevels(brightness) }
}

export function fieldsOf(b: SolidBlueprint | GasBlueprint | BlueprintPreview): Fields {
  if (b.body === 'star') return { body: 'star' }
  return b.body === 'solid' ? solidFields(b) : gasFields(b)
}
