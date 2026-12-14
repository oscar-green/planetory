import { fbmRow, longitudeTable } from './noise.js'
import { GAS_MAP_HEIGHT, GAS_MAP_WIDTH, parseGasGiant, type GasGiantDefinition } from './gasDefinition.js'

/** Packed half-float canonical weather channels with dimensions and identity. */
export type GasWeatherMap = { width: number; height: number; pixels: Uint16Array<ArrayBuffer>; key: string }

/** Palette, band and storm edits reuse this field; only its noise seeds matter. */
export function gasWeatherKey(d: GasGiantDefinition) {
  return JSON.stringify(['gas-weather-f16-v1', d.generator, d.flowSeed, d.detailSeed])
}

/** Round a bounded [0,1] weather sample to IEEE binary16 without rendering imports. */
export function gasHalf(value: number) {
  // Weather mostly falls in these exponent ranges. Scale them directly while
  // retaining the same rounding and exact encoding for the rarer small values.
  if (value >= 0.5) return 0x3400 + Math.round(value * 2048)
  if (value >= 0.25) return 0x3000 + Math.round(value * 4096)
  if (value >= 0.125) return 0x2c00 + Math.round(value * 8192)
  if (value >= 0.0625) return 0x2800 + Math.round(value * 16384)
  if (value < 2 ** -14) return Math.round(value * 2 ** 24)
  const exponent = Math.floor(Math.log2(value))
  return ((exponent + 14) << 10) + Math.round(value * 2 ** (10 - exponent))
}

/** One row of weather before packing. Colour maps warp the directions first. */
export function weatherRow(d: GasGiantDefinition, width: number) {
  const row = () => new Float64Array(width)
  const X = row(),
    Y = row(),
    Z = row(),
    broad = row(),
    eddies = row(),
    fine = row(),
    accent = row()
  return {
    X,
    Y,
    Z,
    broad,
    eddies,
    fine,
    accent,
    evaluate() {
      fbmRow(broad, X, Y, Z, width, 3.7, d.flowSeed, 3)
      fbmRow(eddies, X, Y, Z, width, 17.0, d.flowSeed ^ 0x46de, 4)
      fbmRow(fine, X, Y, Z, width, 80, d.detailSeed, 3)
      fbmRow(accent, X, Y, Z, width, 2.6, d.detailSeed ^ 0x1582, 2)
    },
  }
}

function weatherWriter(definition: GasGiantDefinition) {
  const width = GAS_MAP_WIDTH
  const { cos, sin } = longitudeTable(width)
  const { X, Y, Z, evaluate, broad, eddies, fine, accent } = weatherRow(definition, width)
  return (pixels: Uint16Array, first: number, end: number, offset = 0) => {
    for (let r = first; r < end; r++) {
      const latitude = ((r + 0.5) / GAS_MAP_HEIGHT - 0.5) * Math.PI,
        c = Math.cos(latitude)
      Y.fill(Math.sin(latitude))
      for (let x = 0; x < width; x++) {
        X[x] = c * cos[x]
        Z[x] = c * sin[x]
      }
      evaluate()
      for (let x = 0; x < width; x++, offset += 4) {
        pixels[offset] = gasHalf(broad[x])
        pixels[offset + 1] = gasHalf(eddies[x])
        pixels[offset + 2] = gasHalf(fine[x])
        pixels[offset + 3] = gasHalf(accent[x])
      }
    }
  }
}

/** A worker band of canonical binary16 weather, starting at row first. */
export function gasRows(definition: GasGiantDefinition, first: number, end: number) {
  const pixels = new Uint16Array((end - first) * GAS_MAP_WIDTH * 4)
  weatherWriter(definition)(pixels, first, end)
  return pixels
}

/**
 * Build canonical half-float weather channels in bounded row batches. Call step until it returns
 * the completed map. It holds four numeric channels, before the vortex warps that compress cloud filaments.
 * Generated once during preparation, never in the render loop.
 */
export function createGasWeatherBuilder(input: GasGiantDefinition) {
  const definition = parseGasGiant(input),
    width = GAS_MAP_WIDTH,
    height = GAS_MAP_HEIGHT
  const pixels = new Uint16Array(width * height * 4),
    key = gasWeatherKey(definition),
    write = weatherWriter(definition)
  let row = 0
  return {
    progress: () => row / height,
    step(rows = 2): GasWeatherMap | undefined {
      if (!Number.isInteger(rows) || rows < 1 || rows > height) throw new Error('Invalid gas generation batch')
      const end = Math.min(height, row + rows)
      write(pixels, row, end, row * width * 4)
      row = end
      return row === height ? { width, height, pixels, key } : undefined
    },
  }
}
