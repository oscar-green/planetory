import assert from 'node:assert/strict'
import { test } from 'vitest'
import { buildDrainage } from '../src/surface/landMaps.js'
import { buildLava, LAVA_LAKE_DEPTH } from '../src/surface/lava.js'

const WIDTH = 1024,
  HEIGHT = 512,
  SEA = 0.4,
  COUNT = WIDTH * HEIGHT

/** A dry continent on the equator rising to a central mountain belt, with a closed basin on its flank. */
function continent() {
  const field = new Uint8Array(COUNT * 4),
    biomes = new Uint8Array(COUNT * 4)
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
        lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2
      const distance = Math.acos(Math.cos(lat) * Math.cos(lon))
      const belt = Math.max(0, 1 - Math.abs(lon) / 0.12) * Math.max(0, 1 - distance / 0.9)
      let height = SEA - 0.1 + 0.25 * Math.max(0, 1 - distance / 0.9) + 0.3 * belt + 0.015 * Math.sin(lon * 41) * Math.sin(lat * 37)
      const away = Math.hypot(lon - 0.45, lat - 0.1)
      if (away < 0.06) height -= 0.06 * (1 - away / 0.06)
      const i = y * WIDTH + x
      field[i * 4] = Math.round(Math.min(1, Math.max(0, height)) * 255)
      field[i * 4 + 1] = 30
      field[i * 4 + 2] = Math.round((0.5 + 0.5 * belt) * 255)
    }
  return { field, biomes }
}

function erupt(seed: number) {
  const { field, biomes } = continent()
  const { smooth, filled } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, seed)
  return { smooth, ...buildLava({ field, biomes, smooth, filled, width: WIDTH, height: HEIGHT, sea: SEA, seed }) }
}

test('lava comes from a few vents and rifts, stays on land and leaves most of it dark', () => {
  const lava = erupt(3)
  assert.ok(lava.vents >= 4 && lava.vents <= 26, `${lava.vents} vents`)
  assert.ok(lava.channels > 50, `${lava.channels} channel cells`)
  assert.deepEqual(erupt(3).map, lava.map)
  let land = 0,
    lit = 0,
    offshore = 0
  for (let i = 0; i < COUNT; i++) {
    const onLand = lava.smooth[i] > SEA
    land += onLand ? 1 : 0
    const glow = lava.map[i * 4] > 0 || lava.map[COUNT * 4 + i * 4 + 2] > 0
    if (glow && onLand) lit++
    if (glow && lava.smooth[i] < SEA - 0.02) offshore++
  }
  assert.ok(lit / land < 0.1, `${((lit / land) * 100).toFixed(1)}% of the land glows`)
  assert.equal(offshore, 0, 'No lava out at sea')
})

test('channels run downhill and cool away from their sources', () => {
  const { map, smooth } = erupt(5)
  const DX = [1, 1, 0, -1, -1, -1, 0, 1]
  const DY = [0, 1, 1, 1, 0, -1, -1, -1]
  let steps = 0,
    downhill = 0,
    cooler = 0
  for (let i = 0; i < COUNT; i++) {
    const code = map[i * 4 + 1]
    if (!map[i * 4] || !(code & 8)) continue
    const x = i % WIDTH,
      y = (i - x) / WIDTH,
      j = (y + DY[code & 7]) * WIDTH + ((x + DX[code & 7] + WIDTH) % WIDTH)
    if (!map[j * 4]) continue
    steps++
    // Flows route on the filled height with a small perturbation, so a step may rise a little.
    if (smooth[j] <= smooth[i] + 0.006) downhill++
    if (map[j * 4] <= map[i * 4] + 2) cooler++
  }
  assert.ok(steps > 50)
  assert.ok(downhill / steps > 0.95, `${downhill} of ${steps} steps run downhill`)
  // A cooler branch joining a hotter channel warms; most steps cool.
  assert.ok(cooler / steps > 0.8, `${cooler} of ${steps} steps cool`)
})

test('flows that reach a closed basin fill it as a lava lake', () => {
  const { map, smooth } = erupt(7)
  let lake = 0
  for (let i = 0; i < COUNT; i++) if (map[COUNT * 4 + i * 4] > 0 && smooth[i] > SEA) lake++
  assert.ok(lake > 0, 'Some lava pools')
  assert.ok(LAVA_LAKE_DEPTH > 0)
})
