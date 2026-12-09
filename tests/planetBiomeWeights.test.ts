import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import * as THREE from 'three'
import { BIOMES, generateSurfaceField } from '../src/generator/surfaceField.js'
import { newWorld, resolveWorld, type WorldDescription } from '../src/index.js'
import type { PlanetDefinition } from '../src/generator/definition.js'

/** The recolour pass in JS: weight bytes times the palette in linear light, as `biomeRecolour` does on the GPU. */
function recolour(weights: Uint8Array, biomes: Uint8Array, palette: PlanetDefinition['palette']) {
  const colours = BIOMES.map(name => new THREE.Color(palette[name]))
  const out = new Uint8Array(biomes.length)
  for (let i = 0; i < out.length / 4; i++) {
    let r = 0,
      g = 0,
      b = 0
    for (let k = 0; k < 7; k++) {
      const w = weights[i * 8 + k] / 255
      r += colours[k].r * w
      g += colours[k].g * w
      b += colours[k].b * w
    }
    out[i * 4] = Math.round(Math.min(1, r) * 255)
    out[i * 4 + 1] = Math.round(Math.min(1, g) * 255)
    out[i * 4 + 2] = Math.round(Math.min(1, b) * 255)
    out[i * 4 + 3] = biomes[i * 4 + 3]
  }
  return out
}

const LAND = {
  desert: '#f0e0a0',
  tundra: '#5a6b7c',
  rock: '#202020',
  snow: '#ff40ff',
  grass: '#00ff00',
  forest: '#ffffff',
  jungle: '#000000',
}
const PALE = {
  desert: '#ffffff',
  tundra: '#fefefe',
  rock: '#eeeeee',
  snow: '#ffffff',
  grass: '#f8f8f8',
  forest: '#fdfdfd',
  jungle: '#ffffff',
}

// One test per kind: each builds four fields, which a shared CI runner does in a few seconds.
test.each([
  ['continents', 3],
  ['desert', 5],
  ['ice', 8],
  ['monsoon', 2],
  ['islands', 4],
  ['alien', 6],
  ['steppe', 7],
  ['dark', 9],
] as const)('recolouring the biome weights with a palette matches generating with it: %s', (kind, seed) => {
  let worst = 0
  const world: WorldDescription = { ...newWorld(kind, seed) }
  const built = generateSurfaceField(resolveWorld(world).body as PlanetDefinition)
  for (const colors of [{}, LAND, PALE]) {
    const body = resolveWorld({ ...world, colors }).body as PlanetDefinition
    const fresh = generateSurfaceField(body)
    assert.deepEqual(fresh.biomeWeights, built.biomeWeights, 'weights do not depend on colours')
    const mixed = recolour(built.biomeWeights!, built.biomes!, body.palette)
    for (let i = 0; i < mixed.length; i++) worst = Math.max(worst, Math.abs(mixed[i] - fresh.biomes![i]))
  }
  // Measured: 1. The weights round to sum to 255; plain rounding reached 2.
  expect(worst).toBeLessThanOrEqual(1)
})
