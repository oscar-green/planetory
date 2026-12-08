import assert from 'node:assert/strict'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getPlanetBody, planetStyle } from './fixtures.js'
import { parsePlanetBody } from '../src/generator/body.js'
import type { PlanetDefinition } from '../src/generator/definition.js'
import { generatePlanetPixels } from '../src/generator/surfaceField.js'
import { buildLandMaps, LIGHT_TILE_HEIGHT, LIGHT_WIDTH, type LandMaps } from '../src/surface/landMaps.js'
import { solidAirTables } from '../src/surface/airTables.js'
vi.mock('../src/surface/cache.js', () => ({ readSurfaceCache: async () => undefined, writeSurfaceCache: async () => {} }))

/**
 * A nested helper: its own instance of the worker runtime, answering on a later task with
 * browser cloning and transfer, so the owner's split and join run as in a browser.
 */
const made: Helper[] = []
let instances = 0
let failOn: string | undefined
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
})
afterEach(() => vi.unstubAllGlobals())

const body = getPlanetBody('arid')
const air = planetStyle(body).air!
/** Two requests to a fresh worker on nine cores: the first takes one helper for the new air. */
async function requestTwice() {
  const replies: Reply[] = []
  const owner = {
    onmessage: async (_event: { data: unknown }) => {},
    postMessage: (reply: Reply) => replies.push(reply),
    navigator: { hardwareConcurrency: 9 },
  }
  vi.stubGlobal('self', owner)
  vi.stubGlobal('Worker', Helper)
  const runtime = await import('../src/surface/workerRuntime.js')
  runtime.installPlanetSurfaceWorker(() => new Helper() as unknown as Worker)
  await owner.onmessage({ data: { kind: 'surface', body, air } })
  await owner.onmessage({ data: { kind: 'surface', body, air } })
  return replies
}
/** Field, land maps and air on one thread. */
function reference() {
  const definition = parsePlanetBody(body) as PlanetDefinition
  const whole = generatePlanetPixels(definition)
  const { field, biomes, biomeWeights, width, height } = whole
  const land = buildLandMaps(field as Uint8Array, biomes!, biomeWeights!, width, height, definition.terrain.sea, definition.terrain.seed)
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
