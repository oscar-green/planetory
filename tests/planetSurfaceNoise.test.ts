import assert from 'node:assert/strict'
import { test } from 'vitest'
import { fbm, hash, mix } from '../src/generator/noise.js'
import type { Direction } from '../src/generator/topology.js'

// The original eight independent corner hashes are the frozen reference for
// the factored implementation, including signed coordinates and seed overflow.
function referenceFbm(n: Direction, scale: number, seed: number, octaves: number) {
  const fade = (f: number) => f * f * f * (f * (f * 6 - 15) + 10)
  let value = 0,
    weight = 0,
    amplitude = 0.5
  for (let i = 0; i < octaves; i++) {
    const x = n[0] * scale + 17.3,
      y = n[1] * scale - 11.7,
      z = n[2] * scale + 29.1
    const ix = Math.floor(x),
      iy = Math.floor(y),
      iz = Math.floor(z)
    const u = fade(x - ix),
      v = fade(y - iy),
      w = fade(z - iz)
    const layer = (dz: number) =>
      mix(
        mix(hash(ix, iy, iz + dz, seed + i * 1973), hash(ix + 1, iy, iz + dz, seed + i * 1973), u),
        mix(hash(ix, iy + 1, iz + dz, seed + i * 1973), hash(ix + 1, iy + 1, iz + dz, seed + i * 1973), u),
        v,
      )
    value += mix(layer(0), layer(1), w) * amplitude
    weight += amplitude
    amplitude *= 0.48
    scale *= 2.03
  }
  return value / weight
}

test('factored lattice noise exactly preserves the eight-corner reference', () => {
  const directions: Direction[] = [
    [1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
    [-1, -0.2, 0.3],
    [-17.3, 11.7, -29.1],
    [0.125, -0.5, 0.75],
    [-1048576.125, 1048576.5, -1048576.75],
  ]
  for (let i = 0; i < 64; i++) {
    const y = 1 - (2 * (i + 0.5)) / 64,
      radius = Math.sqrt(1 - y * y),
      angle = i * 2.399963229728653
    directions.push([radius * Math.cos(angle), y, radius * Math.sin(angle)])
  }
  for (const n of directions)
    for (const seed of [0, 1, 12345, 0x7fffffff, 0xffffffff]) {
      for (const scale of [1, 2.9, 17, 80])
        for (const octaves of [1, 2, 3, 6]) {
          assert.equal(fbm(n, scale, seed, octaves), referenceFbm(n, scale, seed, octaves))
        }
    }
})
