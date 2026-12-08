import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'vitest'
import {
  createPlanetDefinition,
  decodePlanetDefinition,
  parsePlanetDefinition,
  serializePlanetDefinition,
} from '../src/generator/definition.js'
import { generateField, sampleField, samplePlanet, surfaceFieldKey, cubicWeights, fieldTransfers } from '../src/generator/geography.js'
import { assessHabitablePlanet, createHabitablePlanetDefinition } from '../src/generator/factory.js'
import { createSurfaceTopology, type Direction } from '../src/generator/topology.js'

const definition = createPlanetDefinition({ id: 'test-world', seed: 12345, radius: 1, family: 'continental' })
const recipe = { seed: definition.seed, scale: definition.terrain.scale, definition, quality: 128 }
const field = generateField(recipe)
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const direction = (i: number, count = 2048): Direction => {
  const y = 1 - (2 * (i + 0.5)) / count,
    r = Math.sqrt(1 - y * y),
    a = i * 2.399963229728653
  return [r * Math.cos(a), y, r * Math.sin(a)]
}

test('resolved definitions round trip without reading current creation defaults', () => {
  const restored = decodePlanetDefinition(serializePlanetDefinition(definition))
  assert.deepEqual(restored, definition)
  assert.ok(Object.isFrozen(restored) && Object.isFrozen(restored.palette) && Object.isFrozen(restored.terrain))
  assert.deepEqual(createPlanetDefinition({ id: 'test-world', seed: 12345, radius: 1, family: 'continental' }), definition)
  assert.notDeepEqual(createPlanetDefinition({ id: 'other', seed: 12346, radius: 1, family: 'continental' }).terrain, definition.terrain)
  const custom = parsePlanetDefinition({ ...definition, palette: { ...definition.palette, desert: '#123456' } })
  assert.equal(decodePlanetDefinition(serializePlanetDefinition(custom)).palette.desert, '#123456')
})

test('unsupported versions, invalid values and oversized input fail closed', () => {
  for (const bad of [
    { ...definition, generatorVersion: 'future-v99' },
    { ...definition, samplingVersion: 'unknown' },
    { ...definition, canonicalHeight: 128 },
    { ...definition, radius: Infinity },
    { ...definition, terrain: { ...definition.terrain, sea: NaN } },
    { ...definition, topology: { ...definition.topology, frequency: 4 } },
    { ...definition, palette: { ...definition.palette, ocean: 'red' } },
  ])
    assert.throws(() => parsePlanetDefinition(bad))
  assert.throws(() => decodePlanetDefinition(' '.repeat(12001)))
  assert.throws(() => createPlanetDefinition({ id: 'bad', seed: NaN }))
})

test('all quality choices produce byte-identical geography, biomes, cache keys and samples', () => {
  for (const quality of [256, 512]) {
    const other = generateField({ ...recipe, quality })
    assert.equal(other.height, 512)
    assert.deepEqual(other.pixels, field.pixels)
    assert.deepEqual(other.biomes, field.biomes)
    assert.equal(other.key, field.key)
    for (let i = 0; i < 2048; i++) assert.equal(sampleField(other, direction(i)), sampleField(field, direction(i)))
  }
  assert.equal(surfaceFieldKey(recipe), surfaceFieldKey({ ...recipe }))
  assert.equal(fieldTransfers(field).length, 3)
})

test('legacy canonical geography remains at its historical placement resolution', () => {
  const legacy = generateField({ seed: 0xd11482a9, scale: 3.1, quality: 512 })
  assert.equal(legacy.height, 128)
  assert.equal(legacy.sampling, 'linear')
  assert.equal(legacy.biomes, undefined)
  assert.equal(digest(legacy.pixels), '17e9aefeb811d6c8bcfcd3fbc659b5a50eee1e06968b935c6372dceeb472bb98')
})

test('pinned fixtures protect tectonic-v1 geography and biome output from future generator edits', () => {
  assert.equal(digest(field.pixels), '1a0cfd5d18319835f63409bfcd3b32986e2c024410f11500b322c52d9db0398d')
  assert.equal(digest(field.biomes!), 'f94c8041c3fc8f7c1500c1a9f8c8c5b83b7fa72e509751030e0f95c59c1bfeef')
})

test('one continental world contains several broad climates rather than one global tint', () => {
  const counts = new Map<string, number>()
  for (let i = 0; i < 2048; i++) {
    const n = direction(i),
      sample = samplePlanet(definition, n)
    assert.ok(Math.abs(Object.values(sample.weights).reduce((a, b) => a + b, 0) - 1) < 1e-12)
    if (sampleField(field, n) <= definition.terrain.sea) continue
    const key = Object.entries(sample.weights).sort((a, b) => b[1] - a[1])[0][0]
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const biome of ['snow', 'desert', 'grass', 'forest', 'jungle', 'tundra'])
    assert.ok((counts.get(biome) ?? 0) > 20, `${biome}: ${counts.get(biome)}`)
})

test('climate/palette edits do not change continents or cloud seed stream', () => {
  const changed = parsePlanetDefinition({
    ...definition,
    climate: { ...definition.climate, wetness: 0.75, warmth: 0.7 },
    palette: { ...definition.palette, grass: '#886688' },
  })
  for (let i = 0; i < 100; i++) {
    const n = direction(i, 100),
      a = samplePlanet(definition, n),
      b = samplePlanet(changed, n)
    assert.equal(a.elevation, b.elevation)
    assert.equal(a.cloud, b.cloud)
  }
  assert.notEqual(surfaceFieldKey({ ...recipe, definition: changed }), surfaceFieldKey(recipe))
})

test('cubic kernel is bounded and continuous across the longitude seam and poles', () => {
  for (let i = 0; i <= 100; i++) {
    const w = cubicWeights(i / 100)
    assert.ok(w.every(v => v >= 0))
    assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-12)
  }
  for (const y of [-0.9, -0.3, 0, 0.3, 0.9]) {
    const r = Math.sqrt(1 - y * y)
    assert.ok(Math.abs(sampleField(field, [-r, y, 1e-10]) - sampleField(field, [-r, y, -1e-10])) < 1e-7)
  }
  for (const y of [-1, 1])
    for (const n of [
      [0, y, 0],
      [1e-15, y, 0],
      [-1e-15, y, 0],
      [0, y, 1e-15],
    ] as Direction[])
      assert.ok(Math.abs(sampleField(field, n) - sampleField(field, [0, y, 0])) < 1e-7)
})

test('water/land masks and qualified candidate areas do not use the display resolution', () => {
  const assessment = assessHabitablePlanet(definition, field)
  assert.ok(assessment.sampledLandFraction > 0.2 && assessment.sampledLandFraction < 0.88)
  assert.ok(assessment.suitableRegions.length >= 8)
  assert.equal(createSurfaceTopology(definition.topology.frequency).cells.length, 642)
  const candidate = createHabitablePlanetDefinition({ id: 'dry-world-123', seed: 12345, radius: 1, family: 'continental' })
  assert.ok(candidate.attempts <= 5)
  assert.ok(candidate.suitability.suitableRegions.length >= 8)
  assert.equal(candidate.definition.id, 'dry-world-123')
})
