import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'vitest'
import {
  assembleLight,
  bakeHorizonRows,
  buildDrainage,
  buildLandMaps,
  HORIZON_MIN,
  HORIZON_RANGE,
  LAKE_DEPTH,
  LIGHT_TILE_HEIGHT,
  LIGHT_WIDTH,
  reliefTile,
  shadingRelief,
  validLandMaps,
} from '../src/surface/landMaps.js'
import { resolveWorld } from '../src/resolve.js'
import { generateSurfaceField } from '../src/generator/surfaceField.js'
import { buildLava } from '../src/surface/lava.js'
import { buildSeaGlow } from '../src/surface/seaGlow.js'

const WIDTH = 1024,
  HEIGHT = 512,
  SEA = 0.5
const DX = [1, 1, 0, -1, -1, -1, 0, 1]
const DY = [0, 1, 1, 1, 0, -1, -1, -1]

/** A round continent on the equator, rising to a central range, with an optional closed basin. */
function continent(moisture: number, basin = false) {
  const field = new Uint8Array(WIDTH * HEIGHT * 4),
    biomes = new Uint8Array(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
        lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2
      const distance = Math.acos(Math.cos(lat) * Math.cos(lon))
      let height = SEA - 0.1 + 0.45 * Math.max(0, 1 - distance / 0.7) + 0.03 * Math.sin(lon * 40) * Math.sin(lat * 37)
      if (basin) {
        const away = Math.hypot(lon - 0.35, lat)
        if (away < 0.08) height -= 0.08 * (1 - away / 0.08)
      }
      const i = (y * WIDTH + x) * 4
      field[i] = Math.round(Math.min(1, Math.max(0, height)) * 255)
      field[i + 1] = Math.round(moisture * 255)
      field[i + 2] = 128
    }
  return { field, biomes }
}

const riverCells = (rivers: Uint8Array) => {
  let count = 0
  for (let i = 0; i < rivers.length; i += 4) if (rivers[i] & 16) count++
  return count
}

test('rivers on a wet continent flow downstream until they reach the sea', () => {
  const { field, biomes } = continent(0.8)
  const { rivers } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7)
  assert.ok(riverCells(rivers) > 200, 'A wet continent drains through rivers')
  const isLand = (x: number, y: number) => field[(y * WIDTH + x) * 4] / 255 > SEA + 0.02
  for (let start = 0; start < WIDTH * HEIGHT; start += 97) {
    if (!(rivers[start * 4] & 16)) continue
    let x = start % WIDTH,
      y = Math.floor(start / WIDTH),
      steps = 0
    for (;;) {
      const code = rivers[(y * WIDTH + x) * 4] & 15
      if (code === 0) break
      x = (x + DX[code - 1] + WIDTH) % WIDTH
      y += DY[code - 1]
      assert.ok(++steps < WIDTH * 4, 'A river never loops')
    }
    // The chain ends at its mouth: a water cell, or the shore texel the shader's smoothing calls land.
    assert.ok(!isLand(x, y) || field[(y * WIDTH + x) * 4] / 255 < SEA + 0.03, `River from ${start} ends inland`)
  }
})

test('a flooded plain drains into branching channels without diagonal crossings', () => {
  // A low belt enclosed by two high ridges, wrapping through the longitude seam.
  const width = 256,
    height = 128
  const field = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const y = Math.floor(i / width)
    field[4 * i] = y < 32 || y >= 96 ? 96 : y === 32 || y === 95 ? 220 : 150
    field[4 * i + 1] = 230
  }
  const { rivers, filled } = buildDrainage(field, new Uint8Array(field.length), width, height, SEA, 17)
  const code = (i: number) => rivers[4 * i] & 15
  const next = (i: number) => {
    const d = code(i) - 1
    const x = i % width
    return d < 0 ? -1 : i - x + ((x + DX[d] + width) % width) + DY[d] * width
  }
  // The shader can skip an entire neighbourhood only if it has no river or mouth.
  for (let i = 0; i < width * height; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    let near = false
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const j = Math.max(0, Math.min(height - 1, y + dy)) * width + ((x + dx + width) % width)
        if (rivers[j * 4] & 16) near = true
      }
    assert.equal(Boolean(rivers[i * 4] & 32), near)
  }
  let steps = 0,
    turns = 0
  for (let i = 0; i < width * height; i++) {
    if (!code(i)) continue
    const j = next(i)
    assert.ok(filled[j] < filled[i])
    assert.ok(rivers[j * 4] & 16, 'Channel continues to another segment or a mouth')
    const dx = (j % width) - (i % width)
    if (dx && DY[code(i) - 1]) assert.notEqual(next(i + dx), j - dx, 'The other diagonal cannot cross this channel')
    if (!code(j)) continue
    steps++
    if (code(i) !== code(j)) turns++
  }
  // With uniform flood steps, over 98% of segments followed the grid straight ahead.
  assert.ok(steps > 1000 && turns > steps / 3)
})

test('dry land starts far fewer rivers than wet land', () => {
  const wet = continent(0.8),
    dry = continent(0.1)
  const wetRivers = riverCells(buildDrainage(wet.field, wet.biomes, WIDTH, HEIGHT, SEA, 7).rivers)
  const dryRivers = riverCells(buildDrainage(dry.field, dry.biomes, WIDTH, HEIGHT, SEA, 7).rivers)
  assert.ok(dryRivers * 4 < wetRivers, `${dryRivers} dry against ${wetRivers} wet river cells`)
})

test('a closed basin fills into a lake whose shading height is level', () => {
  const { field, biomes } = continent(0.8, true)
  const { water, shading } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7)
  const x = Math.round((0.35 / (Math.PI * 2) + 0.5) * WIDTH - 0.5),
    y = HEIGHT / 2
  const centre = y * WIDTH + x,
    nearby = y * WIDTH + x + 4
  assert.ok(water[centre * 4] > 0, 'The basin holds a lake')
  assert.ok(water[centre * 4] > water[nearby * 4], 'The lake is deepest where the basin was')
  assert.ok((water[centre * 4] / 255) * LAKE_DEPTH > 0.005)
  assert.ok(Math.abs(shading[centre] - shading[nearby]) < 1e-5, 'The lake surface is flat')
})

test('row marches preserve the original eight horizon angles at the poles and mid-latitudes', () => {
  const relief = Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => 0.01 + ((i * 71) % 257) / 50000)
  const hash = createHash('sha256')
  for (const y of [0, 63, 127, 254]) hash.update(bakeHorizonRows(relief, WIDTH, HEIGHT, y, y + 2))
  assert.equal(hash.digest('hex'), '9a567134c3456d858d9a9711be1b558a276cbaa7b7ff6f560420b9158ad999c5')
})

test('horizons are level on flat ground and rise toward a wall', () => {
  const flat = new Float32Array(WIDTH * HEIGHT).fill(0.01)
  const level = Math.round((-HORIZON_MIN / HORIZON_RANGE) * 255)
  const rows = bakeHorizonRows(flat, WIDTH, HEIGHT, LIGHT_TILE_HEIGHT / 2, LIGHT_TILE_HEIGHT / 2 + 1)
  // The sphere curves away, so a level horizon sits a little below zero elevation.
  for (const value of rows) assert.ok(value <= level && value >= level - 3, `${value} is not level`)

  // A tall wall a few texels east of the equator's x = 512 column.
  const walled = flat.slice()
  for (let y = 0; y < HEIGHT; y++) for (let x = 520; x < 524; x++) walled[y * WIDTH + x] = 0.03
  const row = LIGHT_TILE_HEIGHT / 2,
    column = 512 / (WIDTH / LIGHT_WIDTH) - 1
  const walls = bakeHorizonRows(walled, WIDTH, HEIGHT, row, row + 1)
  // One row: tile 0 holds directions 0-3 (east first), tile 1 directions 4-7 (west first).
  const east = walls[column * 4],
    west = walls[LIGHT_WIDTH * 4 + column * 4]
  assert.ok(east > level + 20, 'The wall raises the eastern horizon')
  assert.ok(west <= level, 'The western horizon stays open')
})

test('relief, lava and sea glow match the original full scans and stable sorts', () => {
  const { body } = resolveWorld({ kind: 'continents', seed: 7 })
  assert.ok('terrain' in body)
  const { pixels: field, biomes, width, height } = generateSurfaceField(body)
  assert.ok(biomes)
  const { sea, seed } = body.terrain
  const { smooth, shading, filled, outflow } = buildDrainage(field, biomes, width, height, sea, seed)
  const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex').slice(0, 16)
  assert.equal(digest(reliefTile(shading, width, height, sea)), 'a28ccb9aed8a88bd')
  assert.equal(digest(buildLava({ field, biomes, smooth, filled, width, height, sea, seed }).map), 'd3d7550990c8caea')
  assert.equal(
    digest(buildSeaGlow({ smooth, outflow, width, height, sea, seed, tileWidth: LIGHT_WIDTH, tileHeight: LIGHT_TILE_HEIGHT })),
    '067f813b10226a9e',
  )
})

test('horizon bands join into the same light map as one bake', () => {
  const { field, biomes } = continent(0.8)
  const whole = buildLandMaps(field, biomes, new Uint8Array(WIDTH * HEIGHT * 8), WIDTH, HEIGHT, SEA, 7)
  assert.ok(validLandMaps(whole, WIDTH, HEIGHT))
  const { shading, smooth, outflow } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7)
  const relief = shadingRelief(shading, SEA)
  const glow = buildSeaGlow({
    smooth,
    outflow,
    width: WIDTH,
    height: HEIGHT,
    sea: SEA,
    seed: 7,
    tileWidth: LIGHT_WIDTH,
    tileHeight: LIGHT_TILE_HEIGHT,
  })
  const edges = [0, 100, 173, LIGHT_TILE_HEIGHT]
  const bands = edges
    .slice(1)
    .map((end, index) => ({ first: edges[index], end, rows: bakeHorizonRows(relief, WIDTH, HEIGHT, edges[index], end) }))
  const joined = assembleLight(bands, reliefTile(shading, WIDTH, HEIGHT, SEA), glow)
  assert.deepEqual(joined, whole.light)
})

test('look-lab valley tuning rebuilds coherent shading without changing canonical terrain or drainage routes', () => {
  const { field, biomes } = continent(0.8)
  const original = field.slice()
  const normal = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7)
  const flat = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7, 0)
  assert.deepEqual(field, original)
  assert.deepEqual(flat.rivers, normal.rivers)
  let carved = 0
  for (let i = 0; i < flat.shading.length; i++) {
    assert.equal(flat.water[i * 4 + 2], 0)
    if (normal.water[i * 4 + 2] > 4) {
      assert.ok(flat.shading[i] > normal.shading[i])
      carved++
    }
  }
  assert.ok(carved > 100, 'The fixture has carved valleys whose shading responds to the control')
})

test('sea glow gathers off river mouths, stays near the sea, dims off dry land, caps small seas and is deterministic', () => {
  const TW = LIGHT_WIDTH,
    TH = LIGHT_TILE_HEIGHT
  const total = (moisture: number) => {
    const { field, biomes } = continent(moisture)
    // A small sea inland of the east coast, fed by the slopes around it.
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
          lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2
        if (Math.hypot(lon - 0.4, lat - 0.2) < 0.06) field[(y * WIDTH + x) * 4] = Math.round((SEA - 0.05) * 255)
      }
    const { rivers, smooth, outflow } = buildDrainage(field, biomes, WIDTH, HEIGHT, SEA, 7)
    const glow = buildSeaGlow({ smooth, outflow, width: WIDTH, height: HEIGHT, sea: SEA, seed: 7, tileWidth: TW, tileHeight: TH })
    const light = (x: number, y: number) => (glow[((y >> 1) * TW + (x >> 1)) * 4] / 255) ** 2
    let sea = 0,
      inland = 0,
      mouths = 0,
      shore = 0,
      mouthCount = 0,
      shoreCount = 0,
      smallSea = 0,
      brightest = 0
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const i = y * WIDTH + x,
          lat = ((y + 0.5) / HEIGHT - 0.5) * Math.PI,
          lon = ((x + 0.5) / WIDTH - 0.5) * Math.PI * 2,
          away = Math.acos(Math.cos(lat) * Math.cos(lon))
        if (Math.hypot(lon - 0.4, lat - 0.2) < 0.04) smallSea = Math.max(smallSea, light(x, y))
        else if (smooth[i] <= SEA) brightest = Math.max(brightest, light(x, y))
        // Well inside the coast, more than the few texels the tile spreads onto land.
        if (away < 0.4 && Math.hypot(lon - 0.4, lat - 0.2) > 0.15) inland += light(x, y)
        if (smooth[i] > SEA) continue
        sea += light(x, y)
        if (rivers[i * 4] & 16) {
          mouths += light(x, y)
          mouthCount++
        } else if (outflow[i] > 0) {
          shore += light(x, y)
          shoreCount++
        }
      }
    return { glow, sea, inland, smallSea, brightest, mouth: mouths / Math.max(1, mouthCount), shore: shore / Math.max(1, shoreCount) }
  }
  const wet = total(0.8),
    dry = total(0.1)
  assert.equal(wet.inland, 0, 'No sea glow deep inland')
  assert.ok(wet.mouth > wet.shore * 1.5, `Mouths ${wet.mouth} glow more than other shores ${wet.shore}`)
  assert.ok(dry.sea < wet.sea, 'Dry land feeds less glow')
  assert.ok(wet.smallSea > 0 && wet.smallSea < 0.14, `The small sea glows ${wet.smallSea} but is capped`)
  assert.ok(wet.brightest > wet.smallSea * 2, `Open coasts ${wet.brightest} outshine the small sea`)
  assert.deepEqual(total(0.8).glow, wet.glow)
})
