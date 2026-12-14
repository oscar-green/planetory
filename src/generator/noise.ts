import type { Direction } from './topology.js'

// Part of the pinned geography generators. Changing constants requires a new version.
/** Deterministic integer-coordinate noise in the zero-to-one range. */
export function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
const fade = (v: number) => v * v * v * (v * (v * 6 - 15) + 10)
/** Linear interpolation of two scalar values; the fraction is not clamped. */
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** Clamp a number to the interval zero through one. */
export const clamp = (x: number) => Math.max(0, Math.min(1, x))
/** Clamped cubic smoothstep interpolation between two scalar boundaries. */
export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
/** Coordinate terms are already multiplied/XORed; retain hash's exact integer mix. */
function corner(xy: number, z: number): number {
  let h = xy ^ z
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
function noise(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z)
  const u = fade(x - ix),
    v = fade(y - iy),
    w = fade(z - iz)
  // Eight corners share six coordinate terms. Factoring them also avoids a
  // closure for every lattice sample without changing interpolation or seeds.
  const x0 = Math.imul(ix, 374761393),
    x1 = Math.imul(ix + 1, 374761393)
  const y0 = Math.imul(iy, 668265263),
    y1 = Math.imul(iy + 1, 668265263)
  const z0 = Math.imul(iz, 2147483647),
    z1 = Math.imul(iz + 1, 2147483647)
  const xy00 = x0 ^ y0 ^ seed,
    xy10 = x1 ^ y0 ^ seed
  const xy01 = x0 ^ y1 ^ seed,
    xy11 = x1 ^ y1 ^ seed
  return mix(
    mix(mix(corner(xy00, z0), corner(xy10, z0), u), mix(corner(xy01, z0), corner(xy11, z0), u), v),
    mix(mix(corner(xy00, z1), corner(xy10, z1), u), mix(corner(xy01, z1), corner(xy11, z1), u), v),
    w,
  )
}
/** Sample seeded fractal lattice noise at a direction for the requested scale and octave count. */
export function fbm(n: Direction, scale: number, seed: number, octaves: number): number {
  let value = 0,
    weight = 0,
    amplitude = 0.5
  for (let i = 0; i < octaves; i++) {
    value += noise(n[0] * scale + 17.3, n[1] * scale - 11.7, n[2] * scale + 29.1, seed + i * 1973) * amplitude
    weight += amplitude
    amplitude *= 0.48
    scale *= 2.03
  }
  return value / weight
}
/** Named streams do not change when another kind of random parameter is added. */
export function seedFor(seed: number, label: string): number {
  let value = seed >>> 0
  for (let i = 0; i < label.length; i++) value = Math.imul(value ^ label.charCodeAt(i), 16777619) >>> 0
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d)
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b)
  return (value ^ (value >>> 16)) >>> 0
}

/**
 * One lattice-noise octave for a list of points: out[i] = noise(X[i] * scale + 17.3, ...),
 * exactly as one `fbm` octave samples it. Neighbouring points usually share a
 * lattice cell, so the eight corner hashes of the last cell are kept and reused.
 */
export function noiseRow(out: Float64Array, X: Float64Array, Y: Float64Array, Z: Float64Array, count: number, scale: number, seed: number) {
  let cx = 0,
    cy = 0,
    cz = 0,
    known = false
  let c0 = 0,
    c1 = 0,
    c2 = 0,
    c3 = 0,
    c4 = 0,
    c5 = 0,
    c6 = 0,
    c7 = 0
  for (let i = 0; i < count; i++) {
    const x = X[i] * scale + 17.3,
      y = Y[i] * scale - 11.7,
      z = Z[i] * scale + 29.1
    const ix = Math.floor(x),
      iy = Math.floor(y),
      iz = Math.floor(z)
    if (!known || ix !== cx || iy !== cy || iz !== cz) {
      const x0 = Math.imul(ix, 374761393),
        x1 = Math.imul(ix + 1, 374761393)
      const y0 = Math.imul(iy, 668265263),
        y1 = Math.imul(iy + 1, 668265263)
      const z0 = Math.imul(iz, 2147483647),
        z1 = Math.imul(iz + 1, 2147483647)
      const xy00 = x0 ^ y0 ^ seed,
        xy10 = x1 ^ y0 ^ seed,
        xy01 = x0 ^ y1 ^ seed,
        xy11 = x1 ^ y1 ^ seed
      c0 = corner(xy00, z0)
      c1 = corner(xy10, z0)
      c2 = corner(xy01, z0)
      c3 = corner(xy11, z0)
      c4 = corner(xy00, z1)
      c5 = corner(xy10, z1)
      c6 = corner(xy01, z1)
      c7 = corner(xy11, z1)
      cx = ix
      cy = iy
      cz = iz
      known = true
    }
    const u = fade(x - ix),
      v = fade(y - iy),
      w = fade(z - iz)
    out[i] = mix(mix(mix(c0, c1, u), mix(c2, c3, u), v), mix(mix(c4, c5, u), mix(c6, c7, u), v), w)
  }
}

const octaveScratch = { values: new Float64Array(0) }
/** `fbm` for a list of points, bit for bit: octaves are added per point in the same order. */
export function fbmRow(
  out: Float64Array,
  X: Float64Array,
  Y: Float64Array,
  Z: Float64Array,
  count: number,
  scale: number,
  seed: number,
  octaves: number,
) {
  if (octaveScratch.values.length < count) octaveScratch.values = new Float64Array(count)
  const values = octaveScratch.values
  out.fill(0, 0, count)
  let weight = 0,
    amplitude = 0.5
  for (let o = 0; o < octaves; o++) {
    noiseRow(values, X, Y, Z, count, scale, seed + o * 1973)
    for (let i = 0; i < count; i++) out[i] += values[i] * amplitude
    weight += amplitude
    amplitude *= 0.48
    scale *= 2.03
  }
  for (let i = 0; i < count; i++) out[i] = out[i] / weight
}

/** Return sine and cosine tables at canonical field column centres. */
export function longitudeTable(width: number) {
  const cos = new Float64Array(width),
    sin = new Float64Array(width)
  for (let x = 0; x < width; x++) {
    const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2
    cos[x] = Math.cos(longitude)
    sin[x] = Math.sin(longitude)
  }
  return { cos, sin }
}
