import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'vitest'
import { createMoonTextureRecipe, generateMoonPixels, validMoonPixels } from '../src/moonTextureData.js'

// Byte fixtures verified against the original synchronous moon renderer.
test('worker moon textures preserve their seeded appearance and validate recipe identity', () => {
  const fixtures = [
    [0, '42d725a23124710dbec3bb4dd40b930b421b3df7e2875b68e67d067ef92a3acd'],
    [1, '240862401c7c220d6be3297b7ac9a81767af4bbbf0a47b51fb80e06e0f355434'],
    [42, 'f72d082e07fcf9b9106b5d1e2f73a14b7a56cf5ec68f0bf898fccacb2794067f'],
    [99127, 'b1c0d7a88c59f3b2ef54c93ce0ea13603e7bb4eaf7ca002a801a6dc20e6e0183'],
    [0x80000000, '810ff32526376faf16c45ed1888028067c35b014ebaf70f76c1a9e712fda0fa3'],
    [0xffffffff, '3d4915b600a9ee1a8499fb97044789cb830a6c616eb54469e36d38ceb9f866e9'],
  ] as const
  for (const [seed, checksum] of fixtures) {
    let state: number = seed
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 0x100000000
    }
    const recipe = createMoonTextureRecipe(random, { r: 0.67, g: 0.63, b: 0.7 })
    const pixels = generateMoonPixels(recipe)
    assert.equal(createHash('sha256').update(pixels.field).digest('hex'), checksum)
    assert.equal(validMoonPixels(pixels, recipe), true)
    assert.equal(validMoonPixels({ ...pixels, field: pixels.field.subarray(4) }, recipe), false)
    assert.equal(validMoonPixels(pixels, { ...recipe, terrainSeed: recipe.terrainSeed + 1 }), false)
  }
})

test('row pruning preserves polar, seam, overlapping and radial-edge craters', () => {
  const recipe = createMoonTextureRecipe(() => 0.9, { r: 1.3, g: 0.06, b: 0 })
  recipe.craters = [
    { u: 0.001, v: 0.08, radius: 0.11, depth: 0.65 },
    { u: 0.999, v: 0.92, radius: 0.035, depth: 0.25 },
    // These align a texel with the existing 1.3-radius cutoff.
    { u: 0.00390625, v: 0.5078125 + 0.075 * 1.3, radius: 0.075, depth: 0.65 },
    { u: 0.50390625, v: 0.5078125 - 0.035 * 1.3, radius: 0.035, depth: 0.25 },
    { u: 0.9, v: 0.836, radius: 0.09575, depth: 0.61 },
    { u: 0.9, v: 0.836, radius: 0.09575, depth: 0.35 },
  ]
  const pixels = generateMoonPixels(recipe)
  assert.equal(createHash('sha256').update(pixels.field).digest('hex'), 'b5c783b4d6f9da8104bbf3cec2ee789ab2ccda1c3d78555652a99fe7662eac31')
})
