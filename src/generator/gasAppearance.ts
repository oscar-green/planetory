import { clamp, fbm, longitudeTable, mix, smooth } from './noise.js'
import { weatherRow } from './gasWeather.js'
import type { Direction } from './topology.js'
import { GAS_MAP_HEIGHT, GAS_MAP_WIDTH, parseGasGiant, type GasGiantDefinition } from './gasDefinition.js'

/** An RGBA byte image of sampled gas appearance with its identity key. */
export type GasMap = { width: number; height: number; pixels: Uint8Array<ArrayBuffer>; key: string }
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
/** Convert one linear-light colour component to sRGB encoding. */
export const gasSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055)
const normalize = (x: number, y: number, z: number): Direction => {
  const length = Math.hypot(x, y, z)
  if (!Number.isFinite(length) || length < 1e-12) throw new Error('Invalid gas sample direction')
  return [x / length, y / length, z / length]
}
/** Unwarped numeric weather. Storms and palette blending stay at display resolution. */
export function gasWeatherAt(p: Direction, d: GasGiantDefinition) {
  return [
    fbm(p, 3.7, d.flowSeed, 3),
    fbm(p, 17.0, d.flowSeed ^ 0x46de, 4),
    fbm(p, 80, d.detailSeed, 3),
    fbm(p, 2.6, d.detailSeed ^ 0x1582, 2),
  ] as const
}
function gasLook(d: GasGiantDefinition) {
  const palette = d.palette.map(hex => [1, 3, 5].map(offset => linear(parseInt(hex.slice(offset, offset + 2), 16) / 255)))
  const storms = d.storms.map(s => {
    const c = Math.cos(s.latitude),
      y = Math.sin(s.latitude),
      x = Math.cos(s.longitude),
      z = Math.sin(s.longitude)
    return { ...s, n: [c * x, y, c * z], t: [-z, 0, x], b: [-y * x, c, -y * z] }
  })
  function warp(n: Direction) {
    let p = n,
      stormMask = 0,
      eye = 0
    for (const s of storms) {
      const facing = p[0] * s.n[0] + p[1] * s.n[1] + p[2] * s.n[2]
      if (facing <= 0) continue
      const tx = p[0] * s.t[0] + p[1] * s.t[1] + p[2] * s.t[2]
      const by = p[0] * s.b[0] + p[1] * s.b[1] + p[2] * s.b[2]
      const x = tx / s.width,
        y = by / s.height,
        r2 = x * x + y * y
      if (r2 >= 2.25) continue
      const envelope = 1 - smooth(0.15, 2.25, r2),
        turn = s.twist * envelope * envelope
      const u = (Math.cos(turn) * x - Math.sin(turn) * y) * s.width
      const v = (Math.sin(turn) * x + Math.cos(turn) * y) * s.height
      // Warp the cloud field itself; no separate elliptical decal or longitude seam.
      p = normalize(
        p[0] + s.t[0] * (u - tx) + s.b[0] * (v - by),
        p[1] + s.t[1] * (u - tx) + s.b[1] * (v - by),
        p[2] + s.t[2] * (u - tx) + s.b[2] * (v - by),
      )
      stormMask = Math.max(stormMask, envelope * 0.45)
      eye = Math.max(eye, 1 - smooth(0.025, 0.15, r2))
    }
    return { p, stormMask, eye }
  }
  function colour(
    ny: number,
    py: number,
    stormMask: number,
    eye: number,
    broad: number,
    eddies: number,
    fine: number,
    tint: number,
  ): Direction {
    broad -= 0.5
    eddies -= 0.5
    fine -= 0.5
    const warpedY = py + d.turbulence * (broad * 0.2 + eddies * 0.065)
    const phase = warpedY * d.bands * Math.PI + broad * 1.4
    const belt = Math.sin(phase) * 0.3 + Math.sin(phase * 0.47 + 1.8) * 0.17
    const filament = Math.sin(phase * 3.7 + eddies * 18) * 0.045
    let value = clamp(0.5 + (belt + filament + eddies * 0.6) * d.contrast)
    // Soften polar band convergence without a singular atan/longitude calculation.
    const cap = smooth(0.82, 0.99, Math.abs(ny))
    value = mix(value, clamp(0.42 + broad * 0.8 + eddies * 0.45), cap * 0.6)
    const at = value * 3,
      index = Math.min(2, Math.floor(at)),
      blend = smooth(0, 1, at - index)
    const accent = smooth(0.42, 0.69, tint) * (0.16 + stormMask) * (1 - cap * 0.4)
    const channel = (k: number) => {
      const base = mix(palette[index][k], palette[index + 1][k], blend)
      return clamp(mix(base, palette[4][k], accent) * (0.94 + fine * 0.25) + palette[3][k] * eye * 0.07)
    }
    return [channel(0), channel(1), channel(2)]
  }
  return { warp, colour }
}

/** A sampler of gas colour at a direction, in linear RGB. Deterministic for a definition and independent of time. */
export function createGasSampler(value: GasGiantDefinition): (direction: Direction) => Direction {
  const d = parseGasGiant(value)
  const { warp, colour } = gasLook(d)
  return direction => {
    const n = normalize(...direction)
    const { p, stormMask, eye } = warp(n)
    const [broad, eddies, fine, tint] = gasWeatherAt(p, d)
    return colour(n[1], p[1], stormMask, eye, broad, eddies, fine, tint)
  }
}

/** Linear RGB across one latitude. Reuse the weather buffers for the next row. */
export function gasColourRow(d: GasGiantDefinition, width: number) {
  const { warp, colour } = gasLook(d)
  const { cos, sin } = longitudeTable(width)
  const { X, Y, Z, evaluate, broad, eddies, fine, accent } = weatherRow(d, width)
  const north = new Float64Array(width),
    masks = new Float64Array(width),
    eyes = new Float64Array(width),
    rgb = new Float64Array(width * 3)
  return (latitude: number) => {
    const y = Math.sin(latitude),
      c = Math.cos(latitude)
    for (let x = 0; x < width; x++) {
      const n = normalize(c * cos[x], y, c * sin[x])
      const { p, stormMask, eye } = warp(n)
      north[x] = n[1]
      X[x] = p[0]
      Y[x] = p[1]
      Z[x] = p[2]
      masks[x] = stormMask
      eyes[x] = eye
    }
    evaluate()
    for (let x = 0; x < width; x++) {
      const c = colour(north[x], Y[x], masks[x], eyes[x], broad[x], eddies[x], fine[x], accent[x])
      rgb[3 * x] = c[0]
      rgb[3 * x + 1] = c[1]
      rgb[3 * x + 2] = c[2]
    }
    return rgb
  }
}
/** No ID, radius, presentation quality or camera in the appearance identity. */
export function gasAppearanceKey(value: GasGiantDefinition): string {
  const d = parseGasGiant(value)
  return JSON.stringify([d.generator, d.flowSeed, d.detailSeed, d.bands, d.turbulence, d.contrast, d.palette, d.storms])
}
/** Cooperative row builder: cancellation is dropping the builder, never exposing a partial map. */
export function createGasMapBuilder(definition: GasGiantDefinition) {
  const width = GAS_MAP_WIDTH,
    height = GAS_MAP_HEIGHT,
    sample = gasColourRow(parseGasGiant(definition), width)
  const pixels = new Uint8Array(width * height * 4),
    key = gasAppearanceKey(definition)
  let row = 0
  return {
    progress: () => row / height,
    step(rows = 2): GasMap | undefined {
      if (!Number.isInteger(rows) || rows < 1 || rows > height) throw new Error('Invalid gas generation batch')
      const end = Math.min(height, row + rows)
      for (; row < end; row++) {
        const color = sample(((row + 0.5) / height - 0.5) * Math.PI)
        for (let x = 0; x < width; x++) {
          const offset = (row * width + x) * 4
          for (let k = 0; k < 3; k++) pixels[offset + k] = Math.round(clamp(gasSrgb(color[3 * x + k])) * 255)
          pixels[offset + 3] = 255
        }
      }
      return row === height ? { width, height, pixels, key } : undefined
    },
  }
}
/** Generate a full gas appearance image synchronously from a validated definition. */
export function generateGasMap(definition: GasGiantDefinition): GasMap {
  return createGasMapBuilder(definition).step(GAS_MAP_HEIGHT)!
}
