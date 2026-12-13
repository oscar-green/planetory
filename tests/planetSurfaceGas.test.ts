import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'vitest'
import { DataUtils } from 'three'
import { gasFlowClock, gasFlowUniforms } from '../src/surface/gasFlow.js'
import { GAS_PALETTES, type GasPalette } from '../src/config/gasGiants.js'
import { createGasGiant, decodeGasGiant, parseGasGiant, serializeGasGiant } from '../src/generator/gasDefinition.js'
import {
  createGasMapBuilder,
  createGasSampler,
  gasColourRow,
  gasAppearanceKey,
  gasWeatherAt,
  generateGasMap,
} from '../src/generator/gasAppearance.js'
import { createGasWeatherBuilder, gasWeatherKey } from '../src/generator/gasWeather.js'

const make = () => createGasGiant({ id: 'gas-fixture', seed: 17819, palette: 'lagoon' })
const digest = (pixels: Uint8Array) => createHash('sha256').update(pixels).digest('hex')

test('gas worlds are reproducible, immutable resolved non-surface definitions', () => {
  const a = make(),
    b = make()
  assert.deepEqual(a, b)
  assert.deepEqual(decodeGasGiant(serializeGasGiant(a)), a)
  assert.equal(a.kind, 'gas-giant')
  assert.equal('terrain' in a, false)
  assert.equal('topology' in a, false)
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.palette) && Object.isFrozen(a.storms[0]))
  assert.notDeepEqual(make(), createGasGiant({ id: 'gas-fixture', seed: 17820, palette: 'lagoon' }))
})

test('asymmetric storm filaments rotate continuously across half and full turns', () => {
  const uniforms = gasFlowUniforms(make())
  const period = Math.abs(uniforms.uGasFlowStormPeriod.value[0])
  const position = (time: number) => {
    gasFlowClock(uniforms, time)
    const angle = uniforms.uGasFlowStormTurn.value[0]
    return [Math.cos(angle), Math.sin(angle)]
  }
  assert.ok(position(period / 2)[0] < -0.999)
  for (const t of [0, period / 2, period, period * 100000]) {
    const [x, y] = position(t - 0.001)
    const [u, v] = position(t + 0.001)
    assert.ok(Math.hypot(u - x, v - y) < 0.0001)
  }
})

test('gas definitions reject corrupt, unsupported and unbounded inputs', () => {
  const a = make()
  for (const bad of [
    null,
    [],
    {},
    { ...a, kind: 'solid' },
    { ...a, generator: 'gas-bands-v2' },
    { ...a, radius: 99 },
    { ...a, bands: 6.5 },
    { ...a, turbulence: NaN },
    { ...a, palette: ['red'] },
    { ...a, storms: Array(11).fill(a.storms[0]) },
    { ...a, storms: [{ ...a.storms[0], width: 0 }] },
    { ...a, seed: -1 },
    { ...a, id: '' },
  ])
    assert.throws(() => parseGasGiant(bad))
  assert.throws(() => decodeGasGiant(' '.repeat(12001)))
  assert.throws(() => createGasGiant({ id: 'bad', seed: 1, palette: '__proto__' as GasPalette }))
})
test('radius, IDs and display metadata cannot relocate cloud features', () => {
  const a = make(),
    b = parseGasGiant({ ...a, id: 'another', radius: 3, quality: 128, sun: 170 })
  assert.equal(gasAppearanceKey(a), gasAppearanceKey(b))
  const p = createGasSampler(a),
    q = createGasSampler(b)
  for (const direction of [
    [1, 0, 0],
    [0, 1, 0],
    [-1, 0.2, 0.3],
  ] as const)
    assert.deepEqual(p(direction), q(direction))
})
test('palette edits preserve the explicit flow and storm layout', () => {
  const a = make(),
    b = createGasGiant({ id: a.id, seed: a.seed, palette: 'amethyst' })
  assert.deepEqual(a.storms, b.storms)
  assert.equal(a.flowSeed, b.flowSeed)
  assert.equal(a.bands, b.bands)
  assert.notEqual(gasAppearanceKey(a), gasAppearanceKey(b))
})
test('gas sampling is bounded and seamless at both poles and the longitude wrap', () => {
  const sample = createGasSampler(make())
  for (const direction of [
    [0, 1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [-1, 0, 0],
  ] as const)
    assert.ok(sample(direction).every(v => Number.isFinite(v) && v >= 0 && v <= 1))
  const a = sample([-1, 0, 1e-10]),
    b = sample([-1, 0, -1e-10])
  assert.ok(a.every((v, k) => Math.abs(v - b[k]) < 1e-7))
  for (const sign of [-1, 1]) {
    const top = sample([0, sign, 0])
    for (let i = 0; i < 10; i++)
      assert.ok(sample([Math.cos(i) * 1e-9, sign, Math.sin(i) * 1e-9]).every((v, k) => Math.abs(v - top[k]) < 1e-6))
  }
  assert.throws(() => sample([0, 0, 0]))
})
test('row colour matches individual gas samples, including the storm latitudes', () => {
  const d = make(),
    sample = createGasSampler(d),
    width = 257
  const row = gasColourRow(d, width)
  for (const lat of [-Math.PI / 2, 0, Math.PI / 2, ...d.storms.map(s => s.latitude)]) {
    const rgb = row(lat)
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width - 0.5) * Math.PI * 2
      const colour = sample([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)])
      for (let k = 0; k < 3; k++) assert.equal(rgb[x * 3 + k], colour[k])
    }
  }
})

test('cooperative generation is byte-identical to synchronous generation', () => {
  const d = make(),
    direct = generateGasMap(d),
    builder = createGasMapBuilder(d)
  assert.equal(builder.progress(), 0)
  assert.throws(() => builder.step(0))
  let result
  while (!result) result = builder.step(37)
  assert.deepEqual(result, direct)
  assert.equal(builder.progress(), 1)
  assert.equal(direct.width, 1024)
  assert.equal(direct.height, 512)
  assert.equal(digest(direct.pixels), '20051847e448b9b36c157c54387697669fc5a16f1c1e82a0ab2dee0c4de47ac0')
})
test('all six palette families have distinct maps with opaque cloud tops', () => {
  const hashes = new Set<string>()
  for (const palette of Object.keys(GAS_PALETTES) as GasPalette[]) {
    const map = generateGasMap(createGasGiant({ id: 'gallery', seed: 17819, palette }))
    hashes.add(digest(map.pixels))
    for (let i = 3; i < map.pixels.length; i += 4) assert.equal(map.pixels[i], 255)
  }
  assert.equal(hashes.size, 6)
})
test('removing storms and turbulence is a supported art direction', () => {
  const d = parseGasGiant({ ...make(), storms: [], turbulence: 0, bands: 4 })
  const a = createGasSampler(d),
    b = createGasSampler(make())
  assert.notDeepEqual(a([0.5, 0.1, 0.8]), b([0.5, 0.1, 0.8]))
})
test('prepared weather encodes the pinned unwarped noise in bounded half floats', () => {
  const definition = make(),
    builder = createGasWeatherBuilder(definition)
  assert.equal(builder.progress(), 0)
  assert.throws(() => builder.step(0))
  assert.equal(builder.step(1), undefined)
  assert.equal(builder.progress(), 1 / 512)
  let map
  while (!map) map = builder.step(37)
  assert.equal(builder.progress(), 1)
  assert.equal(map.pixels.byteLength, 4 * 1024 * 1024)
  assert.equal(digest(new Uint8Array(map.pixels.buffer)), '20e2adf88b56567e22915bb3356e5aebfd09e73e2aa4b2536868340ea96b7f1d')
  assert.ok(
    map.pixels.every(value => value <= 0x3c00),
    'All half floats must be finite and in [0,1]',
  )
  for (const [x, y] of [
    [0, 0],
    [1023, 0],
    [0, 511],
    [1023, 511],
    [267, 132],
    [512, 256],
  ]) {
    const latitude = ((y + 0.5) / map.height - 0.5) * Math.PI
    const longitude = ((x + 0.5) / map.width - 0.5) * Math.PI * 2
    const c = Math.cos(latitude)
    const expected = gasWeatherAt([c * Math.cos(longitude), Math.sin(latitude), c * Math.sin(longitude)], definition)
    for (let k = 0; k < 4; k++) {
      const actual = DataUtils.fromHalfFloat(map.pixels[(y * map.width + x) * 4 + k])
      assert.ok(Math.abs(actual - expected[k]) <= 2 ** -12, 'Weather must match within half-float rounding')
    }
  }
  assert.equal(map.key, gasWeatherKey(parseGasGiant({ ...definition, bands: 4, storms: [], radius: 3 })))
  assert.notEqual(map.key, gasWeatherKey(parseGasGiant({ ...definition, flowSeed: 123 })))
})
