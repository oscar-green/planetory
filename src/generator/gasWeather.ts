import { gasWeatherAt } from './gasAppearance.js'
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
    key = gasWeatherKey(definition)
  let row = 0
  return {
    progress: () => row / height,
    step(rows = 2): GasWeatherMap | undefined {
      if (!Number.isInteger(rows) || rows < 1 || rows > height) throw new Error('Invalid gas generation batch')
      const end = Math.min(height, row + rows)
      for (; row < end; row++) {
        const latitude = ((row + 0.5) / height - 0.5) * Math.PI,
          y = Math.sin(latitude),
          c = Math.cos(latitude)
        for (let x = 0; x < width; x++) {
          const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2
          const weather = gasWeatherAt([c * Math.cos(longitude), y, c * Math.sin(longitude)], definition)
          const offset = (row * width + x) * 4
          for (let k = 0; k < 4; k++) pixels[offset + k] = gasHalf(weather[k])
        }
      }
      return row === height ? { width, height, pixels, key } : undefined
    },
  }
}
