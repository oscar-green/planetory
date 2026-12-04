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

function settle(moisture: number) {
  const { field, biomes } = continent(moisture)
  const { rivers } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 3)
  return { field, ...buildSettlements(field, biomes, rivers, WIDTH, HEIGHT, SEA, 3) }
}

test('settlements light wet land with towns and roads, and are deterministic', () => {
  const wet = settle(0.6)
  assert.ok(wet.cities > 10 && wet.roads > 10, `${wet.cities} cities, ${wet.roads} roads`)
  assert.deepEqual(settle(0.6).map, wet.map)
  let onLand = 0,
    total = 0,
    roadTexels = 0
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const light = (wet.map[i * 4] / 255) ** 2
    total += light
    if (wet.field[i * 4] / 255 > SEA - 0.01) onLand += light
    if (wet.map[i * 4 + 1]) roadTexels++
  }
  assert.ok(onLand / total > 0.97, 'Light stays on land')
  assert.ok(roadTexels > 500, 'Roads link the cities')
})

test('deserts stay dark', () => {
  const total = (map: Uint8Array) => {
    let sum = 0
    for (let i = 0; i < map.length; i += 4) sum += (map[i] / 255) ** 2
    return sum
  }
  assert.ok(total(settle(0.05).map) < total(settle(0.6).map) * 0.05)
})
