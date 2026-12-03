import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getPlanetBody } from './fixtures.js'
import { planetBodyKey } from '../src/generator/body.js'
import { createMoonTextureRecipe, generateMoonPixels } from '../src/moonTextureData.js'
import { AIR_TABLE_LENGTH } from '../src/surface/airTables.js'
const body = getPlanetBody('temperate')
class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage?: (event: { data: unknown }) => void
  onerror?: () => void
  onmessageerror?: () => void
  postMessage = vi.fn()
  terminate = vi.fn()
  constructor() {
    FakeWorker.instances.push(this)
  }
}
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  FakeWorker.instances = []
  vi.stubGlobal('Worker', FakeWorker)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const pixels = () => ({
  key: planetBodyKey(body),
  width: 1024,
  height: 512,
  field: new Uint8Array(2097152),
  biomes: new Uint8Array(2097152),
  air: new Uint16Array(AIR_TABLE_LENGTH),
})

test('a timeout retries once then rejects without foreground or lower-resolution terrain', async () => {
  const { requestPlanetPixels } = await import('../src/surface/loader.js')
  const pending = requestPlanetPixels(body),
    rejected = expect(pending.data).rejects.toThrow('Planet generation failed')
  await vi.advanceTimersByTimeAsync(24_000)
  await rejected
  expect(FakeWorker.instances).toHaveLength(2)
  expect(FakeWorker.instances.every(w => w.terminate.mock.calls.length === 1)).toBe(true)
})
test('cancellation settles immediately and ignores a late worker reply', async () => {
  const { requestPlanetPixels } = await import('../src/surface/loader.js')
  const pending = requestPlanetPixels(body),
    rejected = expect(pending.data).rejects.toThrow('cancelled')
  await vi.advanceTimersByTimeAsync(0)
  const stale = FakeWorker.instances[0].onmessage!
  pending.cancel()
  stale({ data: { data: pixels() } })
  await rejected
  await vi.advanceTimersByTimeAsync(24_000)
  expect(FakeWorker.instances).toHaveLength(1)
})
test('successful generation reuses the worker and validates exact definition and buffer sizes', async () => {
  const { requestPlanetPixels } = await import('../src/surface/loader.js')
  const first = requestPlanetPixels(body)
  await vi.advanceTimersByTimeAsync(0)
  const data = pixels()
  FakeWorker.instances[0].onmessage!({ data: { data } })
  await expect(first.data).resolves.toBe(data)
  const next = requestPlanetPixels(body)
  await vi.advanceTimersByTimeAsync(0)
  expect(FakeWorker.instances).toHaveLength(1)
  FakeWorker.instances[0].onmessage!({ data: { data: { ...data, width: 64 } } })
  expect(FakeWorker.instances).toHaveLength(2)
  FakeWorker.instances[1].onmessage!({ data: { data } })
  await expect(next.data).resolves.toBe(data)
  // Air tables with an infinite value are rejected like a malformed field.
  const third = requestPlanetPixels(body)
  await vi.advanceTimersByTimeAsync(0)
  const air = new Uint16Array(AIR_TABLE_LENGTH)
  air[7] = 0x7c00
  FakeWorker.instances[1].onmessage!({ data: { data: { ...data, air } } })
  expect(FakeWorker.instances).toHaveLength(3)
  third.cancel()
})

test('planet and moon jobs share the idle worker; cancelled moon jobs ignore late results', async () => {
  const { requestPlanetPixels, requestMoonPixels } = await import('../src/surface/loader.js')
  const planet = requestPlanetPixels(body)
  await vi.advanceTimersByTimeAsync(0)
  FakeWorker.instances[0].onmessage!({ data: { data: pixels() } })
  await planet.data
  const recipe = createMoonTextureRecipe(() => 0.4, { r: 0.6, g: 0.6, b: 0.6 })
  const moon = requestMoonPixels(recipe)
  await vi.advanceTimersByTimeAsync(0)
  expect(FakeWorker.instances).toHaveLength(1)
  expect(FakeWorker.instances[0].postMessage).toHaveBeenLastCalledWith({ kind: 'moon', recipe })
  const data = generateMoonPixels(recipe)
  FakeWorker.instances[0].onmessage!({ data: { data } })
  await expect(moon.data).resolves.toBe(data)
  const cancelled = requestMoonPixels(recipe),
    rejected = expect(cancelled.data).rejects.toThrow('cancelled')
  await vi.advanceTimersByTimeAsync(0)
  const late = FakeWorker.instances[0].onmessage!
  cancelled.cancel()
  late({ data: { data } })
  await rejected
  expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce()
})
