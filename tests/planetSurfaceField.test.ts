import assert from 'node:assert/strict'
import { test } from 'vitest'
import { createPlanetBody } from '../src/generator/body.js'
import { createPlanetDefinition } from '../src/generator/definition.js'
import { samplePlanet, samplePlanetPoints } from '../src/generator/index.js'
import { assembleBands, drainageField, generateBand, generatePlanetPixels, generateSurfaceField } from '../src/generator/surfaceField.js'
import { targetLandShare, terrainPlan } from '../src/generator/tectonic.js'
import { createGasWeatherBuilder } from '../src/generator/gasWeather.js'
import type { Direction } from '../src/generator/topology.js'

const bytes = (data: { field: ArrayBufferView; biomes?: ArrayBufferView; biomeWeights?: ArrayBufferView }) => [
  Buffer.from(data.field.buffer, data.field.byteOffset, data.field.byteLength),
  ...(data.biomes ? [Buffer.from(data.biomes.buffer, data.biomes.byteOffset, data.biomes.byteLength)] : []),
  ...(data.biomeWeights ? [Buffer.from(data.biomeWeights.buffer, data.biomeWeights.byteOffset, data.biomeWeights.byteLength)] : []),
]
// Uneven bands, including single-row bands at both poles.
const cuts = [0, 1, 37, 256, 511, 512]

test('helper bands join into the same bytes as one pass, for solid and gas worlds', () => {
  const solid = createPlanetBody({ id: 'band-solid', seed: 90210, family: 'island' })
  const plan = terrainPlan(solid as never)
  const banded = assembleBands(
    solid,
    cuts.slice(1).map((end, i) => generateBand(solid, cuts[i], end, plan)),
  )
  assert.deepEqual(bytes(banded), bytes(generatePlanetPixels(solid)))
  assert.throws(() => generateBand(solid, 0, 8), /plan/)

  const gas = createPlanetBody({ id: 'band-gas', seed: 7, gas: 'ember' })
  const builder = createGasWeatherBuilder(gas as never)
  let reference
  while (!reference) reference = builder.step(64)
  const gasBands = assembleBands(
    gas,
    cuts.slice(1).map((end, i) => generateBand(gas, cuts[i], end)),
  )
  assert.deepEqual(bytes(gasBands)[0], Buffer.from(reference.pixels.buffer))
})

const definition = createPlanetDefinition({ id: 'field-test', seed: 4242, radius: 1, family: 'continental' })
const field = generateSurfaceField(definition)
const texel = (x: number, y: number): Direction => {
  const latitude = ((y + 0.5) / field.height - 0.5) * Math.PI,
    longitude = ((x + 0.5) / field.width - 0.5) * Math.PI * 2
  return [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude), Math.cos(latitude) * Math.sin(longitude)]
}

test('a survey preserves scalar samples across batches, poles and the longitude seam', () => {
  const points = Array.from({ length: 2051 }, (_, i) => texel((i * 389) % field.width, (i * 131) % field.height))
  points[1023] = [-1, 0, 0]
  points[1024] = [-1, 0, -0]
  points[1025] = [0, 1, 0]
  points[2048] = [0, -1, 0]
  assert.deepEqual(samplePlanetPoints(definition, []), [])
  assert.deepEqual(
    samplePlanetPoints(definition, points),
    points.map(n => samplePlanet(definition, n)),
  )
})

test('editing a sampled draft leaves the original world’s cached climate intact', () => {
  const world = createPlanetDefinition({ id: 'draft', seed: 4242, family: 'continental' })
  const draft = structuredClone(world)
  const n: Direction = [1, 0, 0]
  const before = samplePlanet(draft, n)
  Object.assign(draft.climate, { warmth: 0.4 })
  assert.notEqual(samplePlanet(draft, n).temperature, before.temperature)
  assert.deepEqual(samplePlanet(world, n), before)
})

test('blueprint drainage uses the same height, moisture and ice bytes as the complete field', () => {
  const reduced = drainageField(terrainPlan(definition))
  for (let i = 0; i < field.pixels.length; i += 4) {
    assert.equal(reduced.pixels[i], field.pixels[i])
    assert.equal(reduced.pixels[i + 1], field.pixels[i + 1])
    assert.equal(reduced.biomes[i + 3], field.biomes![i + 3])
  }
})

test('point queries (surveys, previews) agree with the canonical field at its texels', () => {
  const positions: [number, number][] = []
  for (let i = 0; i < 4000; i++) positions.push([(i * 389) % field.width, 2 + ((i * 131) % (field.height - 4))])
  const samples = samplePlanetPoints(
    definition,
    positions.map(([x, y]) => texel(x, y)),
  )
  let disagreements = 0
  samples.forEach((sample, i) => {
    const [x, y] = positions[i],
      stored = field.pixels[(y * field.width + x) * 4] / 255
    assert.ok(Math.abs(sample.elevation - stored) < 1.5 / 255, `texel ${x},${y}: ${sample.elevation} against ${stored}`)
    if (sample.elevation > definition.terrain.sea !== stored > definition.terrain.sea) disagreements++
  })
  assert.ok(disagreements <= 4, `${disagreements} land/water disagreements`)
})

test('each world keeps the land share its sea level and contrast ask for, with no seam', () => {
  for (const [family, seed] of [
    ['continental', 7],
    ['island', 12],
    ['cold-steppe', 21],
  ] as const) {
    const world = createPlanetDefinition({ id: `share-${family}`, seed, family })
    const data = generateSurfaceField(world)
    let land = 0,
      area = 0,
      seam = 0,
      interior = 0
    for (let y = 0; y < data.height; y++) {
      const weight = Math.cos(((y + 0.5) / data.height - 0.5) * Math.PI)
      const at = (x: number) => data.pixels[(y * data.width + x) * 4]
      for (let x = 0; x < data.width; x++) {
        area += weight
        if (at(x) / 255 > world.terrain.sea) land += weight
      }
      seam += Math.abs(at(data.width - 1) - at(0))
      interior += Math.abs(at(data.width / 2 - 1) - at(data.width / 2))
    }
    assert.ok(Math.abs(land / area - targetLandShare(world)) < 0.03, `${family}: ${land / area} against ${targetLandShare(world)}`)
    assert.ok(seam < interior * 1.5 + data.height, `${family}: seam ${seam} against interior ${interior}`)
  }
})
