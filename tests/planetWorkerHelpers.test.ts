import assert from 'node:assert/strict'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getPlanetBody, planetStyle } from './fixtures.js'
import { parsePlanetBody } from '../src/generator/body.js'
import type { PlanetDefinition } from '../src/generator/definition.js'
import { generatePlanetPixels } from '../src/generator/surfaceField.js'
import { buildLandMaps, LIGHT_TILE_HEIGHT, LIGHT_WIDTH, type LandMaps } from '../src/surface/landMaps.js'
import { airOptics, airOpticsKey, solidAirTables } from '../src/surface/airTables.js'
import type { AirReply } from '../src/surface/workerRuntime.js'
vi.mock('../src/surface/cache.js', () => ({ readSurfaceCache: async () => undefined, writeSurfaceCache: async () => {} }))
const airBuild = vi.hoisted(() => ({ fail: false }))
vi.mock('../src/surface/airTables.js', async original => {
  const air = await original<typeof import('../src/surface/airTables.js')>()
  return {
    ...air,
    solidAirTables: (input: Parameters<typeof solidAirTables>[0]) => {
      if (airBuild.fail) throw new Error('Air table build failed')
      return air.solidAirTables(input)
    },
  }
})

/**
 * A nested helper: its own instance of the worker runtime, answering on a later task with
 * browser cloning and transfer, so the owner's split and join run as in a browser.
 */
const made: Helper[] = []
let instances = 0
let failOn: string | undefined
let truncateHorizons = false
class Helper {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror = null
  terminate = vi.fn()
  private inbox: Promise<(data: unknown) => void>
  constructor() {
    made.push(this)
    const runtime = new URL(`../src/surface/workerRuntime.ts?helper=${instances++}`, import.meta.url).href
    this.inbox = import(/* @vite-ignore */ runtime).then(module => {
      const scope = {
        onmessage: (_event: { data: unknown }) => {},
        postMessage: (message: unknown, options?: StructuredSerializeOptions) => {
          const data = structuredClone(message, options)
          setTimeout(() => this.onmessage?.({ data }))
        },
      }
      // One process holds every worker: this helper is `self` while it installs and answers
      // (helper requests are answered synchronously).
      const within = (run: () => void) => {
        const owner = globalThis.self
        vi.stubGlobal('self', scope)
        run()
        vi.stubGlobal('self', owner)
      }
      within(() => module.installPlanetSurfaceWorker())
      return (data: unknown) => within(() => void scope.onmessage({ data }))
    })
  }
  postMessage(message: { kind: string }, options?: StructuredSerializeOptions) {
    // A helper that crashes on one kind of request.
    if (message.kind === failOn) return void setTimeout(() => this.onerror?.())
    if (message.kind === 'horizons' && truncateHorizons)
      return void setTimeout(() => this.onmessage?.({ data: { band: new Uint8Array(4) } }))
    const data = structuredClone(message, options)
    void this.inbox.then(deliver => setTimeout(() => deliver(data)))
  }
}
type Reply = {
  data: { field: Uint8Array; biomes: Uint8Array; biomeWeights: Uint8Array; air: Uint16Array; land: LandMaps }
  timing: { helpers: number }
}

beforeEach(() => {
  vi.resetModules()
  made.length = 0
  failOn = undefined
  truncateHorizons = false
  airBuild.fail = false
})
afterEach(() => vi.unstubAllGlobals())

const body = getPlanetBody('arid')
const air = planetStyle(body).air!
/** Two requests to a fresh worker on nine cores: the first takes one helper for the new air. */
async function requestTwice(makeHelper = () => new Helper()) {
  const { owner, replies } = await installOwner(makeHelper)
  await owner.onmessage({ data: { kind: 'surface', body, air } })
  await owner.onmessage({ data: { kind: 'surface', body, air } })
  return replies
}

async function installOwner(makeHelper = () => new Helper(), hardwareConcurrency = 9) {
  const replies: Reply[] = []
  const owner = {
    onmessage: async (_event: { data: unknown }) => {},
    postMessage: (reply: Reply, options?: StructuredSerializeOptions) => replies.push(structuredClone(reply, options)),
    navigator: { hardwareConcurrency },
  }
  vi.stubGlobal('self', owner)
  vi.stubGlobal('Worker', Helper)
  const runtime = await import('../src/surface/workerRuntime.js')
  runtime.installPlanetSurfaceWorker(() => makeHelper() as unknown as Worker)
  return { owner, replies }
}
/** Field, land maps and air on one thread. */
function reference() {
  const definition = parsePlanetBody(body) as PlanetDefinition
  const whole = generatePlanetPixels(definition)
  const { field, biomes, biomeWeights, width, height } = whole
  const land = buildLandMaps(
    field as Uint8Array,
    biomes!,
    biomeWeights!,
    width,
    height,
    definition.terrain.sea,
    definition.terrain.seed,
    definition.climate.seed,
  )
  return { field, biomes, biomeWeights, land, air: solidAirTables(air) }
}
function assertSame(replies: Reply[], whole: ReturnType<typeof reference>) {
  for (const { data } of replies) {
    assert.deepEqual(data.field, whole.field)
    assert.deepEqual(data.biomes, whole.biomes)
    assert.deepEqual(data.biomeWeights, whole.biomeWeights)
    assert.deepEqual(data.land, whole.land)
    assert.deepEqual(data.air, whole.air)
  }
}

test('nested helpers split the field, the air and the land maps, and join them byte for byte', { timeout: 60_000 }, async () => {
  const replies = await requestTwice()
  const whole = reference()
  // Every map built on a helper has content, so the comparison means something.
  const glow = whole.land.light.subarray(LIGHT_WIDTH * LIGHT_TILE_HEIGHT * 4 * 3)
  expect([whole.land.lava, glow, whole.land.light.subarray(0, LIGHT_WIDTH * 4)].map(map => map.some(Boolean))).toEqual([true, true, true])
  // Seven helpers generate while one builds the air; then all eight, the air reused.
  expect(replies.map(reply => reply.timing.helpers)).toEqual([7, 8])
  // No helper failed, so nothing fell back to this worker.
  expect(made.map(helper => helper.terminate.mock.calls.length)).toEqual(Array(8).fill(0))
  assertSame(replies, whole)
})

test.each(['tables', 'lava'])(
  'a helper failing on %s leaves the rest to this worker, with the same bytes',
  { timeout: 60_000 },
  async kind => {
    failOn = kind
    const replies = await requestTwice()
    expect(made.map(helper => helper.terminate.mock.calls.length)).toEqual(Array(8).fill(1))
    // Helpers are not used again.
    expect(replies.map(reply => reply.timing.helpers)).toEqual(kind === 'tables' ? [0, 0] : [7, 0])
    assertSame(replies, reference())
  },
)

test('a factory that fails after starting a helper releases it and falls back', { timeout: 60_000 }, async () => {
  const replies = await requestTwice(() => {
    if (made.length) throw new Error('Second helper could not start')
    return new Helper()
  })
  expect(made.map(helper => helper.terminate.mock.calls.length)).toEqual([1])
  expect(replies.map(reply => reply.timing.helpers)).toEqual([0, 0])
  assertSame(replies, reference())
})

test('a truncated horizon reply falls back instead of caching an incomplete map', { timeout: 60_000 }, async () => {
  truncateHorizons = true
  const replies = await requestTwice()
  expect(Buffer.compare(replies[0].data.land.light, reference().land.light)).toBe(0)
  expect(made.map(helper => helper.terminate.mock.calls.length)).toEqual(Array(8).fill(1))
  expect(replies.map(reply => reply.timing.helpers)).toEqual([7, 0])
})

test('a failed air build can be retried on the same owner', { timeout: 60_000 }, async () => {
  const { owner, replies } = await installOwner()
  airBuild.fail = true
  failOn = 'tables'
  await owner.onmessage({ data: { kind: 'surface', body, air } })
  expect(replies[0]).toEqual({ error: 'Air table build failed' })
  airBuild.fail = false
  await owner.onmessage({ data: { kind: 'air', air } })
  const live = (replies[1] as unknown as { data?: AirReply }).data
  expect(live?.key).toBe(airOpticsKey(airOptics(air)))
  assert.deepEqual(live?.tables, solidAirTables(air))
})

test('a live air edit can reply while a surface is building on the same owner', { timeout: 60_000 }, async () => {
  const { owner, replies } = await installOwner()
  const surface = owner.onmessage({ data: { kind: 'surface', body, air } })
  const edit = { ...air, scatter: [1, 0.5, 0.25] as const }
  await owner.onmessage({ data: { kind: 'air', air: edit } })
  const live = (replies[0] as unknown as { data?: AirReply }).data
  expect(live?.key).toBe(airOpticsKey(airOptics(edit)))
  assert.deepEqual(live?.tables, solidAirTables(edit))
  await surface
  assertSame([replies[1]], reference())
})

test('air caches four keys and refreshing a key keeps it past eviction', async () => {
  const { owner, replies } = await installOwner()
  const request = async (density: number) => {
    const optics = { ...air, density }
    await owner.onmessage({ data: { kind: 'air', air: optics } })
    return replies.at(-1) as unknown as { data?: AirReply; error?: string }
  }
  for (const density of [0.5, 0.6, 0.7, 0.8, 0.5, 0.9]) expect((await request(density)).data?.key).toBeTruthy()
  airBuild.fail = true
  for (const density of [0.5, 0.7, 0.8, 0.9]) expect((await request(density)).data?.key).toBeTruthy()
  expect((await request(0.6)).error).toBe('Air table build failed')
})

test('a free helper takes horizon work while another helper is still building air', { timeout: 60_000 }, async () => {
  let markMapsDone!: () => void, releaseAir!: () => void
  const landMapsDone = new Promise<void>(resolve => (markMapsDone = resolve))
  const airGate = new Promise<void>(resolve => (releaseAir = resolve))
  let landMaps = 0,
    horizonStarted = false
  class HeldAirHelper extends Helper {
    postMessage(message: { kind: string }, options?: StructuredSerializeOptions) {
      if (message.kind === 'tables') return void airGate.then(() => super.postMessage(message, options))
      if (message.kind === 'horizons') horizonStarted = true
      if (message.kind === 'lava' || message.kind === 'glow') {
        const reply = this.onmessage
        this.onmessage = event => {
          reply?.(event)
          if (++landMaps === 2) markMapsDone()
        }
      }
      super.postMessage(message, options)
    }
  }
  const { owner, replies } = await installOwner(() => new HeldAirHelper(), 4)
  const surface = owner.onmessage({ data: { kind: 'surface', body, air } })
  await landMapsDone
  await new Promise(resolve => setTimeout(resolve, 0))
  const startedBeforeAir = horizonStarted
  releaseAir()
  await surface
  expect(startedBeforeAir).toBe(true)
  assertSame(replies, reference())
})
