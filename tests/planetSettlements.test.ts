import assert from 'node:assert/strict'
import { test } from 'vitest'
import { buildDrainage } from '../src/surface/landMaps.js'
import { buildSettlements } from '../src/surface/settlements.js'

const WIDTH = 1024,
  HEIGHT = 512,
  SEA = 0.5

/** A round, low continent on the equator with uniform moisture. */
function continent(moisture: number) {
  const field = new Uint8Array(WIDTH * HEIGHT * 4),
    biomes = new Uint8Array(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
        lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2
      const distance = Math.acos(Math.cos(lat) * Math.cos(lon))
      const height = SEA - 0.05 + 0.2 * Math.max(0, 1 - distance / 0.8) + 0.02 * Math.sin(lon * 23) * Math.sin(lat * 19)
      const i = (y * WIDTH + x) * 4
      field[i] = Math.round(Math.min(1, Math.max(0, height)) * 255)
      field[i + 1] = Math.round(moisture * 255)
      field[i + 2] = 128
    }
  return { field, biomes }
}

/** Biome weights of one biome everywhere (`BIOMES` order), or none. */
function weightsOf(biome?: number) {
  const weights = new Uint8Array(WIDTH * HEIGHT * 8)
  if (biome !== undefined) for (let i = biome; i < weights.length; i += 8) weights[i] = 255
  return weights
}

function settle(moisture: number, weights = weightsOf(), biomes = continent(moisture).biomes) {
  const { field } = continent(moisture)
  const { rivers, smooth } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 3)
  return { field, ...buildSettlements({ field, biomes, weights, rivers, smooth, width: WIDTH, height: HEIGHT, sea: SEA, seed: 3 }) }
}

test('settlements light wet land with towns and roads, and are deterministic', () => {
  const wet = settle(0.6)
  assert.ok(wet.cities > 10 && wet.roads > 10, `${wet.cities} cities, ${wet.roads} roads`)
  assert.deepEqual(settle(0.6).map, wet.map)
  let onLand = 0,
    total = 0,
    roadTexels = 0,
    roadLight = 0,
    clipped = 0
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const light = (wet.map[i * 4] / 255) ** 2
    total += light
    if (wet.field[i * 4] / 255 > SEA - 0.01) onLand += light
    if (light === 1) clipped++
    if (wet.map[i * 4 + 1]) {
      roadTexels++
      roadLight += light
    }
  }
  assert.ok(onLand / total > 0.97, 'Light stays on land')
  assert.ok(roadTexels > 500, 'Roads link the cities')
  assert.ok(roadLight > total * 0.8, 'Light concentrates along city avenues and connecting roads')
  assert.ok(clipped < total * 0.05, 'Bright cores leave room for variation in the baked lights')
})

test('deserts stay dark', () => {
  const total = (map: Uint8Array) => {
    let sum = 0
    for (let i = 0; i < map.length; i += 4) sum += (map[i] / 255) ** 2
    return sum
  }
  assert.ok(total(settle(0.05).map) < total(settle(0.6).map) * 0.05)
  // Barren biomes come from the weights: wet snowfields (0) stay dark, wet grassland (4) does not.
  assert.ok(total(settle(0.6, weightsOf(4)).map) > total(settle(0.6).map) * 0.9)
  assert.equal(total(settle(0.6, weightsOf(0)).map), 0)
})

test('biome colours do not move settlements', () => {
  const recoloured = new Uint8Array(WIDTH * HEIGHT * 4).map((_, i) => (i % 4 === 3 ? 0 : (i * 37) & 255))
  assert.deepEqual(settle(0.6, weightsOf(4), recoloured).map, settle(0.6, weightsOf(4)).map)
})

test('small islands are not left dark by regional development', () => {
  const field = new Uint8Array(WIDTH * HEIGHT * 4),
    biomes = new Uint8Array(WIDTH * HEIGHT * 4)
  // A ring of small, low, wet islands around the equator.
  const islands = Array.from({ length: 12 }, (_, k) => ({ lon: -Math.PI + (k + 0.5) * ((Math.PI * 2) / 12), lat: (k % 3) * 0.2 - 0.2 }))
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
        lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2
      let height = SEA - 0.05
      for (const island of islands) {
        const d = Math.acos(Math.sin(lat) * Math.sin(island.lat) + Math.cos(lat) * Math.cos(island.lat) * Math.cos(lon - island.lon))
        height = Math.max(height, SEA + 0.06 * (1 - d / 0.07) - 0.002)
      }
      const i = (y * WIDTH + x) * 4
      field[i] = Math.round(Math.min(1, height) * 255)
      field[i + 1] = Math.round(0.6 * 255)
    }
  const { rivers, smooth } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 5)
  const { map } = buildSettlements({ field, biomes, weights: weightsOf(), rivers, smooth, width: WIDTH, height: HEIGHT, sea: SEA, seed: 5 })
  for (const island of islands) {
    const cx = Math.floor((island.lon / (Math.PI * 2) + 0.5) * WIDTH),
      cy = Math.floor((island.lat / Math.PI + 0.5) * HEIGHT)
    let light = 0
    for (let y = cy - 10; y <= cy + 10; y++) for (let x = cx - 10; x <= cx + 10; x++) light += (map[(y * WIDTH + x) * 4] / 255) ** 2
    assert.ok(light > 1, `island at ${island.lon.toFixed(2)}, ${island.lat.toFixed(2)} is lit (${light.toFixed(2)})`)
  }
})
