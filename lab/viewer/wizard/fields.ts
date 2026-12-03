import type { BlueprintGrid, BlueprintPreview, GasBlueprint, SolidBlueprint, SolidPreview } from 'planetory'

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
  plates: { count: number; masks: Float32Array }
}
export type GasFields = {
  body: 'gas'
  /** Smoothed cloud-top brightness, GRID_W x GRID_H, and the four band-edge levels (quantiles 0.2 to 0.8). */
  brightness: Float32Array
  levels: number[]
}
export type Fields = SolidFields | GasFields

/** Box blur over 3 x 3 texels, `passes` times; longitude wraps, latitude clamps. */
export function blur(source: BlueprintGrid, passes: number): BlueprintGrid {
  const { width: w, height: h } = source
  let a = Float32Array.from(source.data)
  const b = new Float32Array(a.length)
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0,
          n = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -1; dx <= 1; dx++) {
            sum += a[yy * w + ((x + dx + w) % w)]
            n++
          }
        }
        b[y * w + x] = sum / n
      }
    a = b.slice()
  }
  return { width: w, height: h, channels: 1, data: a }
}

/** Halve a grid by averaging 2 x 2 texels. */
function halve(data: Float32Array, w: number, h: number) {
  const out = new Float32Array((w / 2) * (h / 2))
  for (let y = 0; y < h / 2; y++)
    for (let x = 0; x < w / 2; x++)
      out[y * (w / 2) + x] =
        (data[2 * y * w + 2 * x] + data[2 * y * w + 2 * x + 1] + data[(2 * y + 1) * w + 2 * x] + data[(2 * y + 1) * w + 2 * x + 1]) / 4
  return out
}
/** Double a grid bilinearly, texel centres to texel centres; longitude wraps. */
function double(data: Float32Array, w: number, h: number) {
  const W = w * 2,
    H = h * 2,
    out = new Float32Array(W * H)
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

/** Fields of a solid blueprint, or of its preview (whose elevation is only on the coarse grid). */
export function solidFields(b: SolidBlueprint | SolidPreview): SolidFields {
  const sea = b.seaLevel
  const preview = 'preview' in b
  const coast = preview ? double(minus(b.height.data, sea), GRID_W, GRID_H) : minus(b.height.data, sea)
  const relief = preview ? minus(blur(b.height, 1).data, sea) : minus(halve(blur(b.height, 1).data, COAST_W, COAST_H), sea)
  return {
    body: 'solid',
    span: 1 - sea,
    coast,
    relief,
    temperature: blur(b.climate.temperature, 2).data,
    biomes: Float32Array.from(b.climate.biomes.data),
    seaIce: Float32Array.from(b.climate.seaIce.data),
    plates: plateMasks(b.plates.owner, b.plates.count),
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

/** The quantile levels the band edges are traced at. */
export function bandLevels(brightness: Float32Array) {
  const sorted = Float32Array.from(brightness).sort()
  return [0.2, 0.4, 0.6, 0.8].map(f => sorted[Math.floor(sorted.length * f)])
}

export function gasFields(b: GasBlueprint): GasFields {
  const soft = blur(b.brightness, 1)
  return { body: 'gas', brightness: halve(soft.data, COAST_W, COAST_H), levels: bandLevels(soft.data) }
}

export function fieldsOf(b: SolidBlueprint | GasBlueprint | BlueprintPreview): Fields {
  return b.body === 'solid' ? solidFields(b) : gasFields(b)
}

export function fieldBuffers(f: Fields): ArrayBuffer[] {
  return (f.body === 'solid' ? [f.coast, f.relief, f.temperature, f.biomes, f.seaIce, f.plates.masks] : [f.brightness]).map(
    a => a.buffer as ArrayBuffer,
  )
}
