import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getPlanetDefinition, planetStyle } from './fixtures.js'
import { LAND_MAPS_VERSION, LIGHT_TILE_HEIGHT, LIGHT_TILES, LIGHT_WIDTH, type LandMaps } from '../src/surface/landMaps.js'
const state = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), generate: vi.fn() }))
vi.mock('../src/surface/cache.js', () => ({ readSurfaceCache: state.read, writeSurfaceCache: state.write }))
vi.mock('../src/generator/surfaceField.js', async original => ({
  ...(await original<object>()),
  generatePlanetPixels: state.generate,
}))
const body = getPlanetDefinition('temperate').body!
// Request the air of the chosen style along with the body.
const request = { kind: 'surface', body, air: planetStyle(body).air }
type Pixels = { key: string; width: number; height: number; field: Uint8Array; biomes: Uint8Array; air?: Uint16Array; land?: LandMaps }
const pixels = (): Pixels => ({ key: 'test', width: 2, height: 1, field: new Uint8Array(8), biomes: new Uint8Array(8) })
const landMaps = (): LandMaps => ({
  version: LAND_MAPS_VERSION,
  rivers: new Uint8Array(8),
  water: new Uint8Array(8),
  light: new Uint8Array(LIGHT_WIDTH * LIGHT_TILE_HEIGHT * LIGHT_TILES * 4),
  lights: new Uint8Array(8),
  lava: new Uint8Array(6),
})
const transfers = (data: Pixels) => [
  data.field.buffer,
  data.biomes.buffer,
  data.air?.buffer,
  data.land?.rivers.buffer,
  data.land?.water.buffer,
  data.land?.light.buffer,
  data.land?.lights.buffer,
  data.land?.lava.buffer,
]
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
})
afterEach(() => vi.unstubAllGlobals())
test('a cache hit avoids generation and land building and transfers every geography buffer', async () => {
  const data = pixels()
  data.land = landMaps()
  state.read.mockResolvedValue(data)
  const worker = { onmessage: async (_event: unknown) => {}, postMessage: vi.fn() }
  vi.stubGlobal('self', worker)
  await import('../src/surface/worker.js')
  await worker.onmessage({ data: request })
  expect(state.read).toHaveBeenCalledWith(body)
  expect(state.generate).not.toHaveBeenCalled()
  expect(state.write).not.toHaveBeenCalled()
  expect(data.air).toBeInstanceOf(Uint16Array)
  expect(worker.postMessage).toHaveBeenCalledWith(
    { data, timing: expect.objectContaining({ cached: true }) },
    { transfer: transfers(data) },
  )
})
test('persistence stores a copy, so the reply does not wait and transfer cannot detach the stored buffers', async () => {
  const data = pixels()
  data.field.fill(7)
  state.generate.mockReturnValue(data)
  state.write.mockReturnValue(new Promise<void>(() => {}))
  const worker = { onmessage: async (_event: unknown) => {}, postMessage: vi.fn() }
  vi.stubGlobal('self', worker)
  await import('../src/surface/worker.js')
  await worker.onmessage({ data: request })
  expect(worker.postMessage).toHaveBeenCalledOnce()
  expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ data }), { transfer: transfers(data) })
  const stored = state.write.mock.calls[0][0]
  expect(stored.air).toBeUndefined()
  expect(stored.field).toEqual(data.field)
  expect(stored.field.buffer).not.toBe(data.field.buffer)
  expect(stored.biomes.buffer).not.toBe(data.biomes.buffer)
  // The generated world's land maps are stored as copies too.
  expect(stored.land.light).toEqual(data.land?.light)
  expect(stored.land.light.buffer).not.toBe(data.land?.light.buffer)
  expect(stored.land.lights).toEqual(data.land?.lights)
  expect(stored.land.lights.buffer).not.toBe(data.land?.lights.buffer)
  expect(stored.land.lava).toEqual(data.land?.lava)
  expect(stored.land.lava.buffer).not.toBe(data.land?.lava.buffer)
  expect(stored.land.rivers.buffer).not.toBe(data.land?.rivers.buffer)
})
test('helpers that fail fall back to generating on the surface worker, and are not used again', async () => {
  const data = pixels()
  state.read.mockResolvedValue(undefined)
  state.write.mockResolvedValue(undefined)
  state.generate.mockReturnValue(data)
  const created: { onerror?: () => void; terminate: () => void }[] = []
  class FailingHelper {
    onerror?: () => void
    onmessage?: () => void
    terminate = vi.fn()
    constructor() {
      created.push(this)
    }
    postMessage() {
      queueMicrotask(() => this.onerror?.())
    }
  }
  vi.stubGlobal('Worker', FailingHelper)
  vi.stubGlobal('navigator', { hardwareConcurrency: 4 })
  const worker = { onmessage: async (_event: unknown) => {}, postMessage: vi.fn(), navigator: { hardwareConcurrency: 4 } }
  vi.stubGlobal('self', worker)
  await import('../src/surface/worker.js')
  // The test environment cannot resolve worker module URLs.
  vi.stubGlobal('URL', class {})
  await worker.onmessage({ data: request })
  expect(created).toHaveLength(3)
  expect(created.every(helper => vi.mocked(helper.terminate).mock.calls.length === 1)).toBe(true)
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ data, timing: expect.objectContaining({ helpers: 0 }) }),
    expect.anything(),
  )
  await worker.onmessage({ data: request })
  expect(created).toHaveLength(3)
  expect(state.generate).toHaveBeenCalledTimes(2)
})

test('air-only requests return transferable optics without generating or reading a field', async () => {
  const worker = { onmessage: async (_event: unknown) => {}, postMessage: vi.fn() }
  vi.stubGlobal('self', worker)
  await import('../src/surface/worker.js')
  await worker.onmessage({ data: { kind: 'air', air: request.air } })
  const first = worker.postMessage.mock.calls[0][0].data
  expect(first).toBeInstanceOf(Uint16Array)
  expect(first.some((value: number) => value > 0)).toBe(true)
  expect(worker.postMessage.mock.calls[0][1].transfer).toEqual([first.buffer])
  await worker.onmessage({ data: { kind: 'air', air: request.air } })
  const second = worker.postMessage.mock.calls[1][0].data
  expect(second).toEqual(first)
  expect(second.buffer).not.toBe(first.buffer)
  expect(state.generate).not.toHaveBeenCalled()
  expect(state.read).not.toHaveBeenCalled()
  expect(state.write).not.toHaveBeenCalled()
})
