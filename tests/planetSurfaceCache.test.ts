import { afterEach, expect, test, vi } from 'vitest'
import { readSurfaceCache } from '../src/surface/cache.js'
import { validPlanetPixels } from '../src/surface/data.js'
import { planetBodyKey } from '../src/generator/body.js'
import { getPlanetBody } from './fixtures.js'
const body = getPlanetBody('temperate')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
test('cache identity includes resolved geography and rejects missing, mismatched or detached fields', () => {
  const pixels = {
    key: planetBodyKey(body),
    width: 1024,
    height: 512,
    field: new Uint8Array(2097152),
    biomes: new Uint8Array(2097152),
    biomeWeights: new Uint8Array(4194304),
  }
  expect(validPlanetPixels(pixels, body)).toBe(true)
  expect(validPlanetPixels(pixels, getPlanetBody('violet'))).toBe(false)
  expect(validPlanetPixels({ ...pixels, biomes: undefined }, body)).toBe(false)
  // Entries cached before the biome weights existed are misses.
  expect(validPlanetPixels({ ...pixels, biomeWeights: undefined }, body)).toBe(false)
  expect(validPlanetPixels({ ...pixels, biomeWeights: new Uint8Array(2097152) }, body)).toBe(false)
  expect(validPlanetPixels({ ...pixels, field: new Uint8Array() }, body)).toBe(false)
})
test('unavailable storage is an ordinary cache miss', async () => {
  vi.stubGlobal('indexedDB', undefined)
  await expect(readSurfaceCache(body)).resolves.toBeUndefined()
})
test('gas cache accepts numeric weather and rejects obsolete colour maps or non-finite half floats', () => {
  const gas = getPlanetBody('banded')
  const pixels = { key: planetBodyKey(gas), width: 1024, height: 512, field: new Uint16Array(2097152) }
  expect(validPlanetPixels(pixels, gas)).toBe(true)
  expect(validPlanetPixels({ ...pixels, field: new Uint8Array(2097152) }, gas)).toBe(false)
  expect(validPlanetPixels({ ...pixels, field: new Uint16Array(0) }, gas)).toBe(false)
  for (const index of [0, Math.floor(pixels.field.length / 2), pixels.field.length - 1]) {
    for (const value of [0x3c01, 0x7c00, 0x7e00, 0xbc00]) {
      pixels.field[index] = value
      expect(validPlanetPixels(pixels, gas)).toBe(false)
    }
    pixels.field[index] = 0
  }
  pixels.field[pixels.field.length - 1] = 0x3c00
  expect(validPlanetPixels(pixels, gas)).toBe(true)
})
test('a stalled open times out and closes a late connection', async () => {
  vi.useFakeTimers()
  const request = { onsuccess: () => {}, result: { close: vi.fn() } }
  vi.stubGlobal('indexedDB', { open: () => request })
  const pending = readSurfaceCache(body)
  await vi.advanceTimersByTimeAsync(250)
  await expect(pending).resolves.toBeUndefined()
  request.onsuccess()
  expect(request.result.close).toHaveBeenCalledOnce()
})
