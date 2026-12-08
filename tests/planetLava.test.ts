import assert from 'node:assert/strict'
import { test } from 'vitest'
import { buildDrainage } from '../src/surface/landMaps.js'
import { buildLava } from '../src/surface/lava.js'

const WIDTH = 1024,
  HEIGHT = 512,
  SEA = 0.4,
  COUNT = WIDTH * HEIGHT,
  AW = WIDTH / 2,
  AH = HEIGHT / 2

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

/** A channel cell's two bytes in the line tile below the area tile: heat and the step downstream. */
function cell(map: Uint8Array, x: number, y: number) {
  const o = ((AH + y) * AW + (x >> 1)) * 4 + (x & 1) * 2
  return { heat: map[o] >> 4, direction: (map[o] >> 1) & 7 }
}

/** Whether an area texel (two by two cells) lies under a sea, lake or crater. */
const pooled = (map: Uint8Array, a: number) => map[a * 4] > 128

test('lava comes from a few vents and rifts, stays on land and leaves most of it dark', () => {
  const lava = erupt(3)
  assert.ok(lava.vents >= 4 && lava.vents <= 26, `${lava.vents} vents`)
  assert.ok(lava.channels > 50, `${lava.channels} channel cells`)
  assert.deepEqual(erupt(3).map, lava.map)
  assert.equal(lava.map.length, AW * (AH + HEIGHT) * 4)
  let land = 0,
    lit = 0,
    offshore = 0
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x,
        onLand = lava.smooth[i] > SEA
      land += onLand ? 1 : 0
      const glow = cell(lava.map, x, y).heat > 0 || pooled(lava.map, (y >> 1) * AW + (x >> 1))
      if (glow && onLand) lit++
      // Pools cover whole area texels, so a shore texel may reach a little past the coast.
      if (glow && lava.smooth[i] < SEA - 0.03) offshore++
    }
  assert.ok(lit / land < 0.15, `${((lit / land) * 100).toFixed(1)}% of the land glows`)
  assert.ok(offshore / land < 0.002, `${offshore} cells of lava out at sea`)
})

test('channels run downhill and cool away from their sources', () => {
  const { map, smooth } = erupt(5)
  const DX = [1, 1, 0, -1, -1, -1, 0, 1]
  const DY = [0, 1, 1, 1, 0, -1, -1, -1]
  let steps = 0,
    downhill = 0,
    cooler = 0
  for (let y = 1; y < HEIGHT - 1; y++)
    for (let x = 0; x < WIDTH; x++) {
      const here = cell(map, x, y)
      if (!here.heat) continue
      const nx = (x + DX[here.direction] + WIDTH) % WIDTH,
        ny = y + DY[here.direction],
        next = cell(map, nx, ny)
      if (!next.heat) continue
      steps++
      // Flows route on the filled height with a small perturbation, so a step may rise a little.
      if (smooth[ny * WIDTH + nx] <= smooth[y * WIDTH + x] + 0.006) downhill++
      if (next.heat <= here.heat + 1) cooler++
    }
  assert.ok(steps > 50)
  assert.ok(downhill / steps > 0.9, `${downhill} of ${steps} steps run downhill`)
  // A cooler branch joining a hotter channel warms; most steps cool.
  assert.ok(cooler / steps > 0.8, `${cooler} of ${steps} steps cool`)
})

test('flows feed molten seas and lakes on a small share of the dry land', () => {
  const lava = erupt(7)
  let pools = 0
  for (let a = 0; a < AW * AH; a++) pools += pooled(lava.map, a) ? 1 : 0
  assert.ok(pools > 0, 'Some lava pools')
  assert.ok(lava.pooled > 0.005 && lava.pooled < 0.12, `${(lava.pooled * 100).toFixed(1)}% of dry land pooled`)
})

test('pool crust is hot where melt arrives and cools away from it; channels are hottest at their vents', () => {
  for (const seed of [3, 7]) {
    const { map } = erupt(seed)
    // Pool heat in the area tile's alpha: a wide spread, from crusted to open.
    const heats: number[] = []
    for (let a = 0; a < AW * AH; a++) if (pooled(map, a) && map[a * 4] > 160) heats.push(map[a * 4 + 3] / 255)
    heats.sort((a, b) => a - b)
    const low = heats[Math.floor(heats.length * 0.1)],
      high = heats[Math.floor(heats.length * 0.98)]
    assert.ok(high - low > 0.4, `seed ${seed}: pool heat spans ${low.toFixed(2)}..${high.toFixed(2)}`)
    // Channel heat: a few cells near white at the vents, most of the run cooler.
    let hot = 0,
      cells = 0
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const heat = cell(map, x, y).heat
        if (!heat) continue
        cells++
        if (heat >= 13) hot++
      }
    assert.ok(hot > 0 && hot / cells < 0.25, `seed ${seed}: ${hot} of ${cells} channel cells near white`)
  }
})
