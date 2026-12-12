import { isStarBody, isGasBody, planetBodyKey, type PlanetBody } from './generator/body.js'
import { resolveWorld } from './resolve.js'
import type { WorldDescription } from './world.js'
import { airOptics, airOpticsKey, type PlanetAir } from './surface/airTables.js'
import type { PlanetPixels } from './surface/data.js'
import { requestAirTables, requestPlanetPixels } from './surface/loader.js'

// Leases keep CPU buffers alive without an unbounded global cache. A system takes
// its own lease, so releasing a preload never cancels a system that adopted it.
type Entry = {
  request: ReturnType<typeof requestPlanetPixels>
  variants: Map<string, Promise<PlanetPixels>>
  airRequests: ReturnType<typeof requestAirTables>[]
  owners: number
}
const pending = new Map<string, Entry>()

export function acquirePlanetPixels(body: PlanetBody, air?: PlanetAir) {
  const key = planetBodyKey(body)
  const airKey = air ? airOpticsKey(airOptics(air)) : ''
  let entry = pending.get(key)
  if (!entry) {
    const request = requestPlanetPixels(body, air)
    entry = { request, variants: new Map([[airKey, request.data]]), airRequests: [], owners: 0 }
    pending.set(key, entry)
    const owner = entry
    void entry.request.data.catch(() => {
      if (pending.get(key) === owner) pending.delete(key)
    })
  }
  let variant = entry.variants.get(airKey)
  if (!variant) {
    const extra = air && requestAirTables(air)
    if (extra) entry.airRequests.push(extra)
    variant = Promise.all([entry.request.data, extra?.data]).then(([data, reply]) => ({ ...data, air: reply?.tables, airKey }))
    entry.variants.set(airKey, variant)
    const owner = entry
    void variant.catch(() => owner.variants.delete(airKey))
  }
  entry.owners++
  let lease: Entry | undefined = entry
  let reject!: (error: Error) => void
  const data = Promise.race([
    variant,
    new Promise<never>((_, fail) => {
      reject = fail
    }),
  ])
  void data.catch(() => {})
  return {
    data,
    cancel() {
      if (!lease) return
      const owner = lease
      lease = undefined
      reject(new Error('Planet preparation cancelled'))
      if (--owner.owners === 0) {
        if (pending.get(key) === owner) pending.delete(key)
        owner.request.cancel()
        owner.airRequests.forEach(request => request.cancel())
      }
    },
  }
}

/**
 * Generate CPU field, air tables and land maps without a renderer or GPU resources.
 * Accepts the same world (or body alone) and saved body as createPlanetSystem.
 * Keep the handle until a system is created with the same resolved body;
 * it shares both pending and completed work. Different air only prepares new air tables. ready rejects on failure or cancellation.
 * cancel() releases this handle, including completed buffers; other owners keep their work.
 */
export function preloadPlanet(
  world: WorldDescription | PlanetBody,
  options: { body?: PlanetBody } = {},
): {
  /** Resolves when all CPU data is available. */
  ready: Promise<void>
  /** Release retained CPU data and cancel work if no other preload or system needs it. Idempotent. */
  cancel(): void
} {
  const { body, style } = resolveWorld(world, options.body)
  if (isStarBody(body)) return { ready: Promise.resolve(), cancel() {} }
  const request = acquirePlanetPixels(body, isGasBody(body) ? undefined : style.air)
  const ready = request.data.then(() => {})
  void ready.catch(() => {})
  return { ready, cancel: request.cancel }
}
