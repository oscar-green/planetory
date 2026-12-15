import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  DataTexture,
  HalfFloatType,
  NoColorSpace,
  LinearMipmapLinearFilter,
  LinearFilter,
  NearestFilter,
  RedFormat,
  RGBAFormat,
} from 'three'
import { getPlanetBody, surfaceOptions, setVisualQualityTier } from './fixtures.js'
import { testRenderer } from './renderer.js'
import { acquireSurfaceNoise, DETAIL_NOISE_SIZE } from '../src/surface/detailNoise.js'
import { createSurfaceView } from '../src/surface/view.js'
import { LAND_MAPS_VERSION, LIGHT_TILE_HEIGHT, LIGHT_TILES, LIGHT_WIDTH } from '../src/surface/landMaps.js'

for (const kind of ['scalar', 'corners'] as const)
  test(`active and prepared planets share the ${kind} lattice until its last owner releases it`, () => {
    const first = acquireSurfaceNoise(kind),
      second = acquireSurfaceNoise(kind)
    let disposed = 0
    first.texture.addEventListener('dispose', () => disposed++)
    const pixels = first.texture.image.data
    assert.equal(pixels?.byteLength, DETAIL_NOISE_SIZE ** 3 * (kind === 'scalar' ? 1 : 4))
    assert.equal(first.texture.format, kind === 'scalar' ? RedFormat : RGBAFormat)
    assert.equal(first.texture.magFilter, kind === 'scalar' ? LinearFilter : NearestFilter)
    assert.strictEqual(first.texture, second.texture)
    first.release()
    first.release()
    assert.equal(disposed, 0, 'Cancelling one owner must not release another planet’s detail')
    second.release()
    assert.equal(disposed, 1)
    const restored = acquireSurfaceNoise(kind)
    assert.notStrictEqual(restored.texture, first.texture)
    assert.strictEqual(restored.texture.image.data, pixels, 'Context/scene replacement reuses the bounded CPU basis')
    restored.release()
  })

test('scalar filtering and packed corner reads retain the same periodic lattice values', () => {
  const scalar = acquireSurfaceNoise(),
    corners = acquireSurfaceNoise('corners')
  try {
    assert.notStrictEqual(scalar.texture, corners.texture)
    const values = scalar.texture.image.data,
      packed = corners.texture.image.data
    assert.ok(values && packed)
    assert.deepEqual(
      [0, 1, 63, 64, 4032, 4095, 258048, 262143].map(i => values[i]),
      [88, 170, 129, 203, 81, 218, 160, 244],
      'The cosmetic lattice keeps its seeded values',
    )
    // The final cell crosses both repeat boundaries. These offsets are its
    // four x/y neighbours, not a second implementation of the packer.
    for (const z of [0, 63]) {
      const slice = z * 4096
      assert.deepEqual(Array.from(packed.slice((slice + 4095) * 4, (slice + 4096) * 4)), [
        values[slice + 4095],
        values[slice + 4032],
        values[slice + 63],
        values[slice],
      ])
    }
    for (let i = 0; i < values.length; i++) assert.equal(packed[i * 4], values[i])
    let disposed = false
    corners.texture.addEventListener('dispose', () => {
      disposed = true
    })
    scalar.release()
    assert.equal(disposed, false, 'Releasing scalar readers must retain the packed lattice')
  } finally {
    scalar.release()
    corners.release()
  }
})

test('gas without float targets uploads the original weather and a complete filtered mip chain once', () => {
  const body = getPlanetBody('banded')
  const view = createSurfaceView(1, body, { uniforms: {}, declarations: '', enabled: false }, surfaceOptions(body))
  const renderer = testRenderer(false)
  // One unit in each channel, split across the two 2x2 blocks.
  const field = new Uint16Array(32)
  field[0] = field[21] = field[10] = field[31] = 0x3c00
  const original = field.slice()
  try {
    const [weather] = view.install({ key: 'fixture', width: 4, height: 2, field })
    view.upload(renderer)
    assert.equal(weather.generateMipmaps, false)
    const levels = weather.mipmaps
    assert.deepEqual(levels, [
      { width: 4, height: 2, data: original },
      { width: 2, height: 1, data: new Uint16Array([0x3400, 0x3400, 0, 0, 0, 0, 0x3400, 0x3400]) },
      { width: 1, height: 1, data: new Uint16Array(4).fill(0x3000) },
    ])
    view.upload(renderer)
    assert.strictEqual(weather.mipmaps, levels)
  } finally {
    view.dispose()
  }
})

test('gas shaders share source and enable fine storm and band detail on High and Max', () => {
  const shaders: { source: string; defines: unknown }[] = []
  try {
    for (const tier of ['low', 'medium', 'high', 'max'] as const) {
      setVisualQualityTier(tier)
      const view = createSurfaceView(
        1,
        getPlanetBody('banded'),
        { uniforms: {}, declarations: '', enabled: false },
        surfaceOptions(getPlanetBody('banded')),
      )
      try {
        shaders.push({ source: view.mesh.material.fragmentShader, defines: view.mesh.material.defines })
      } finally {
        view.dispose()
      }
    }
  } finally {
    setVisualQualityTier('high')
  }
  assert.equal(shaders[0].source, shaders[1].source)
  assert.deepEqual(shaders[0].defines, { GAS_FLOW_LOW: 1, GAS_SIM_FAR: 1 })
  assert.deepEqual(shaders[1].defines, {})
  assert.deepEqual(shaders[2], { source: shaders[1].source, defines: { GAS_FINE_DETAIL: 1 } })
  assert.deepEqual(shaders[3], { source: shaders[1].source, defines: { GAS_FINE_DETAIL: 1, PLANET_MAX: 1 } })
})

test('solid and gas detail join staged uploads with the shared lattice without changing canonical buffers', () => {
  for (const id of ['wet', 'banded'] as const) {
    const view = createSurfaceView(
      1,
      getPlanetBody(id),
      { uniforms: {}, declarations: '', enabled: false },
      surfaceOptions(getPlanetBody(id)),
    )
    const field = id === 'banded' ? new Uint16Array(8) : new Uint8Array(8),
      biomes = new Uint8Array(8)
    try {
      const uploads = view.install({ key: 'fixture', width: 2, height: 1, field, ...(id === 'wet' ? { biomes } : {}) })
      assert.ok(uploads[0] instanceof DataTexture)
      assert.strictEqual(uploads[0].image.data, field)
      if (id === 'wet') {
        assert.equal(uploads.length, 11)
        assert.ok(uploads[1] instanceof DataTexture)
        assert.strictEqual(uploads[1].image.data, biomes)
        assert.strictEqual(uploads[2], view.mesh.material.uniforms.uSurfaceNoise.value)
        assert.strictEqual(uploads[3], view.mesh.material.uniforms.uSurfaceNoiseCorners.value)
        // Solid air scattering tables are staged with the surface too.
        assert.strictEqual(uploads[4], view.mesh.material.uniforms.uAirLut.value)
        assert.strictEqual(uploads[5], view.mesh.material.uniforms.uAirGround.value)
        // So are the land maps; without worker land data they stay plain.
        assert.strictEqual(uploads[6], view.mesh.material.uniforms.uRivers.value)
        assert.strictEqual(uploads[7], view.mesh.material.uniforms.uLandWater.value)
        assert.strictEqual(uploads[8], view.mesh.material.uniforms.uLandLight.value)
        assert.strictEqual(uploads[9], view.mesh.material.uniforms.uSettlements.value)
        assert.strictEqual(uploads[10], view.mesh.material.uniforms.uLavaMap.value)
      } else {
        // Gas presentation streaks read the same shared lattice as solid detail.
        assert.equal(uploads.length, 2)
        assert.strictEqual(uploads[1], view.mesh.material.uniforms.uSurfaceNoise.value)
        assert.equal(uploads[0].type, HalfFloatType)
        assert.equal(uploads[0].colorSpace, NoColorSpace)
        assert.equal(uploads[0].minFilter, LinearMipmapLinearFilter)
        assert.equal(uploads[0].generateMipmaps, true)
        assert.doesNotMatch(
          view.mesh.material.fragmentShader,
          /gasHash|gasNoise|gasFbm/,
          'Fixed weather must not be regenerated per flight pixel',
        )
      }
    } finally {
      view.dispose()
    }
  }
})

test('the settlement and lava maps are staged with the land maps and keeps its pixels for context restoration', () => {
  const body = getPlanetBody('wet')
  const view = createSurfaceView(1, body, { uniforms: {}, declarations: '', enabled: false }, surfaceOptions(body))
  const land = {
    version: LAND_MAPS_VERSION,
    rivers: new Uint8Array(32),
    water: new Uint8Array(32),
    light: new Uint8Array(LIGHT_WIDTH * LIGHT_TILE_HEIGHT * LIGHT_TILES * 4),
    lights: new Uint8Array(32),
    lava: new Uint8Array(24),
  }
  try {
    const uploads = view.install({ key: 'fixture', width: 4, height: 2, field: new Uint8Array(32), biomes: new Uint8Array(32), land })
    const settlements = view.mesh.material.uniforms.uSettlements.value
    assert.ok(uploads.includes(settlements))
    assert.ok(settlements instanceof DataTexture)
    // three.js re-uploads retained pixels after a lost context is restored.
    assert.strictEqual(settlements.image.data, land.lights)
    assert.equal(settlements.magFilter, NearestFilter)
    assert.equal(settlements.minFilter, NearestFilter)
    assert.equal(settlements.generateMipmaps, false)
    // The lava map: a filtered, mipmapped area tile above the line tile, in one texture of half the field's width and 1.5 times its height.
    const lava = view.mesh.material.uniforms.uLavaMap.value
    assert.ok(uploads.includes(lava))
    assert.strictEqual(lava.image.data, land.lava)
    assert.equal(lava.image.width, 2)
    assert.equal(lava.image.height, 3)
    assert.equal(lava.generateMipmaps, true)
  } finally {
    view.dispose()
  }
})
