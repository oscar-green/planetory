/// <reference lib="webworker" />
import { crossOriginWorker } from '../crossOrigin.js'
import { isGasBody, parsePlanetBody, type PlanetBody } from '../generator/body.js'
import type { PlanetDefinition } from '../generator/definition.js'
import { assembleBands, FIELD_HEIGHT, FIELD_WIDTH, generateBand, generatePlanetPixels, type FieldBand } from '../generator/surfaceField.js'
import { terrainPlan, type TerrainPlan } from '../generator/tectonic.js'
import type { PlanetPixels } from './data.js'
import { airOptics, airOpticsKey, solidAirTables, validAirTables, type PlanetAir } from './airTables.js'
import { readSurfaceCache, writeSurfaceCache } from './cache.js'
import {
  assembleLight,
  bakeHorizonRows,
  buildDrainage,
  LAND_MAPS_VERSION,
  LIGHT_TILE_HEIGHT,
  LIGHT_WIDTH,
  reliefTile,
  shadingRelief,
  validLandMaps,
  type LandMaps,
  type LandTiming,
} from './landMaps.js'
import { buildSeaGlow, type SeaGlowInput } from './seaGlow.js'
import { buildSettlements } from './settlements.js'
import { buildLava, type LavaInput } from './lava.js'

/** A band of field rows for a helper worker; solid bands carry the world's plan. */
type BandRequest = { kind: 'band'; body: PlanetBody; first: number; end: number; plan?: TerrainPlan }
/** Rows of the land horizon bake for a helper worker. */
type HorizonRequest = { kind: 'horizons'; relief: Float32Array; width: number; height: number; first: number; end: number }
/** A whole land map that reads only drainage, or the air's scattering tables, for a helper worker. */
type MapRequest = { kind: 'lava'; input: LavaInput } | { kind: 'glow'; input: SeaGlowInput } | { kind: 'tables'; air: PlanetAir }
type HelperRequest = BandRequest | HorizonRequest | MapRequest
/** A world's surface; solid worlds also get the scattering tables of the air they are dressed in. */
export type SurfaceRequest = { kind: 'surface'; body: PlanetBody; air?: PlanetAir }
/** Only the scattering tables of one kind of air, for a live air edit. */
export type AirRequest = { kind: 'air'; air: PlanetAir }
/** The reply to an `AirRequest`: packed tables and their optics key. */
export type AirReply = { key: string; tables: Uint16Array<ArrayBuffer> }
type Request = SurfaceRequest | AirRequest | HelperRequest
/** Per-phase worker timing, sent with every surface reply for preparation benches. */
export type SurfaceTiming = {
  cacheRead: number
  generate: number
  /** The wait for air tables built on a helper, after the land maps; built here, they are part of `generate`. */
  air: number
  cacheWrite: number
  cached: boolean
  helpers: number
  /** Generation on helpers: the plan, waits for the first and the last band, the join; `compute` is the slowest band's own work. */
  field?: { plan: number; firstBand: number; bands: number; assemble: number; compute: number }
  land?: LandTiming
}

let installed = false
// Nested helper workers split a field into row bands, build the air's tables and
// share the land maps. They are created on the first generation (while the plan
// is measured) and reused; browsers without nested workers (Safari before 15.5)
// do it all on this worker instead.
const helpers: Worker[] = []
let helpersFailed = false
const helperCount = () => Math.max(0, Math.min(8, (self.navigator?.hardwareConcurrency || 4) - 1))
let createHelper: (() => Worker) | undefined
function startHelpers(count: number) {
  if (typeof Worker === 'undefined') helpersFailed = true
  else
    try {
      while (helpers.length < count)
        helpers.push(
          createHelper?.() ??
            crossOriginWorker('./worker.js', import.meta.url) ??
            new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }),
        )
    } catch {
      dropHelpers()
    }
  return helpersFailed ? [] : helpers.slice(0, count)
}
/** A helper that cannot start or fails: never use helpers again on this worker. */
function dropHelpers() {
  helpersFailed = true
  for (const worker of helpers.splice(0)) worker.terminate()
  // Requests still out on them would never answer.
  for (const reject of pending) reject(new Error('Helpers dropped'))
}
const pending = new Set<(error: Error) => void>()
let bandTime = 0
// One request at a time per helper: a request for a busy helper waits for the one before
// it; an idle helper gets it at once, before this worker carries on with its own share.
const queues = new WeakMap<Worker, Promise<unknown>>()
const bytes = (value: unknown, length: number) => value instanceof Uint8Array && value.length === length

function validBand(request: HelperRequest, value: unknown) {
  switch (request.kind) {
    case 'tables':
      return validAirTables(value)
    case 'lava':
      return bytes(value, request.input.width * request.input.height * 3)
    case 'glow':
      return bytes(value, request.input.tileWidth * request.input.tileHeight * 4)
    case 'horizons':
      return bytes(value, (request.end - request.first) * LIGHT_WIDTH * 4 * 2)
    case 'band': {
      const band = value as FieldBand | undefined
      if (band?.first !== request.first || band.end !== request.end) return false
      const size = (request.end - request.first) * FIELD_WIDTH * 4
      return isGasBody(request.body)
        ? band.field instanceof Uint16Array && band.field.length === size
        : bytes(band.field, size) && bytes(band.biomes, size) && bytes(band.biomeWeights, size * 2)
    }
  }
}

function band<T>(worker: Worker, request: HelperRequest) {
  const before = queues.get(worker)
  const result = before ? before.then(() => post<T>(worker, request)) : post<T>(worker, request)
  const done = result.then(
    () => {},
    () => {},
  )
  queues.set(worker, done)
  void done.then(() => queues.get(worker) === done && queues.delete(worker))
  return result
}
function post<T>(worker: Worker, request: HelperRequest) {
  if (helpersFailed) return Promise.reject(new Error('Helpers dropped'))
  let fail!: (error: Error) => void
  const reply = new Promise<T>((resolve, reject) => {
    fail = reject
    worker.onmessage = (event: MessageEvent<{ band?: T; error?: string; time?: number }>) => {
      const { band, error, time } = event.data ?? {}
      if (band && validBand(request, band)) {
        bandTime = Math.max(bandTime, time ?? 0)
        resolve(band)
      } else reject(new Error(error ?? 'Band failed'))
    }
    worker.onerror = worker.onmessageerror = () => reject(new Error('Band worker failed'))
    worker.postMessage(request)
  })
  pending.add(fail)
  return reply.finally(() => pending.delete(fail))
}
/** Run requests on a pool, each helper taking the next as it finishes; results in request order. */
async function share<T>(pool: Worker[], requests: HelperRequest[]) {
  const results: T[] = []
  let next = 0
  await Promise.all(
    pool.map(async worker => {
      // Air may still be using this helper. Leave map work available to idle helpers.
      const current = queues.get(worker)
      if (current) await current
      while (next < requests.length) {
        const index = next++
        results[index] = await band<T>(worker, requests[index])
      }
    }),
  )
  return results
}
async function generate(
  body: PlanetBody,
  pool: Worker[],
): Promise<{ data: PlanetPixels; helpers: number; field?: SurfaceTiming['field'] }> {
  if (pool.length < 2) return { data: generatePlanetPixels(body), helpers: 0 }
  const started = performance.now()
  const plan = isGasBody(body) ? undefined : terrainPlan(body)
  const planned = performance.now()
  const rows = Math.ceil(FIELD_HEIGHT / pool.length)
  let first = 0
  bandTime = 0
  try {
    const bands = await Promise.all(
      pool.map((worker, index) =>
        band<FieldBand>(worker, { kind: 'band', body, first: index * rows, end: Math.min(FIELD_HEIGHT, (index + 1) * rows), plan }).then(
          value => ((first ||= performance.now()), value),
        ),
      ),
    )
    const joined = performance.now()
    const data = assembleBands(body, bands)
    const field = {
      plan: planned - started,
      firstBand: first - planned,
      bands: joined - planned,
      assemble: performance.now() - joined,
      compute: bandTime,
    }
    return { data, helpers: pool.length, field }
  } catch {
    dropHelpers()
    return { data: generatePlanetPixels(body), helpers: 0 }
  }
}

/**
 * Cosmetic land maps for a solid world. Drainage comes first: every other map
 * reads it. Then helpers build lava, sea glow and the horizon bake while this
 * worker settles the world for its night lights and measures relief; without
 * helpers, all of it here. Each map is the same whichever thread builds it.
 */
async function land(data: PlanetPixels, body: PlanetDefinition) {
  const started = performance.now()
  const field = data.field as Uint8Array,
    biomes = data.biomes!,
    sea = body.terrain.sea,
    seed = body.terrain.seed
  const { width, height } = data
  const { rivers, water, shading, smooth, filled, outflow } = buildDrainage(field, biomes, width, height, sea, seed)
  const drained = performance.now()
  const relief = shadingRelief(shading, sea)
  const lavaInput: LavaInput = { field, biomes, smooth, filled, width, height, sea, seed }
  const glowInput: SeaGlowInput = { smooth, outflow, width, height, sea, seed, tileWidth: LIGHT_WIDTH, tileHeight: LIGHT_TILE_HEIGHT }
  const pool = helpersFailed ? [] : helpers.slice(0, helperCount())
  // The two long maps first, then the horizon bake in bands for the rest of the pool.
  const parts = Math.max(1, pool.length - 2),
    rows = Math.ceil(LIGHT_TILE_HEIGHT / parts)
  const horizonBands = Array.from({ length: parts }, (_, index) => ({
    first: index * rows,
    end: Math.min(LIGHT_TILE_HEIGHT, (index + 1) * rows),
  }))
  const requests: HelperRequest[] = [
    { kind: 'lava', input: lavaInput },
    { kind: 'glow', input: glowInput },
    ...horizonBands.map(({ first, end }): HorizonRequest => ({ kind: 'horizons', relief, width, height, first, end })),
  ]
  const helped = pool.length < 2 ? undefined : share<Uint8Array>(pool, requests)
  void helped?.catch(() => {})
  const lights = buildSettlements({ field, biomes, weights: data.biomeWeights!, rivers, smooth, width, height, sea, seed }).map
  const settled = performance.now()
  const tile = reliefTile(shading, width, height, sea, body.climate.seed)
  const measured = performance.now()
  let maps: Uint8Array[] | undefined
  if (helped)
    try {
      maps = await helped
    } catch {
      dropHelpers()
    }
  const [lava, glow, ...horizons] = maps ?? [
    buildLava(lavaInput).map,
    buildSeaGlow(glowInput),
    bakeHorizonRows(relief, width, height, 0, LIGHT_TILE_HEIGHT),
  ]
  const bands = maps
    ? horizonBands.map((band, index) => ({ ...band, rows: horizons[index] }))
    : [{ first: 0, end: LIGHT_TILE_HEIGHT, rows: horizons[0] }]
  const result: LandMaps = {
    version: LAND_MAPS_VERSION,
    rivers,
    water,
    light: assembleLight(bands, tile, glow),
    lights,
    lava: lava as Uint8Array<ArrayBuffer>,
  }
  // `maps` is the wait for helpers after this worker's own share, or lava, glow and horizons built here.
  const timing: LandTiming = {
    drainage: drained - started,
    settlements: settled - drained,
    relief: measured - settled,
    maps: performance.now() - measured,
  }
  return { maps: result, timing }
}

// A reused worker builds each kind of air once. A colour drag passes through many kinds at
// about 0.5 MB each, so only the most recent few are kept. A new kind costs about as much as
// the field, so it takes one helper from `pool` (the rest generate the field) or is built here.
const airTables = new Map<string, Promise<Uint16Array<ArrayBuffer>>>()

function airFor(air: PlanetAir, pool: Worker[] = []): Promise<AirReply> {
  const key = airOpticsKey(airOptics(air))
  let tables = airTables.get(key)
  if (!tables) {
    const helper = pool.length > 2 ? pool.pop() : undefined
    const build = helper
      ? band<Uint16Array<ArrayBuffer>>(helper, { kind: 'tables', air }).catch(() => (dropHelpers(), solidAirTables(air)))
      : Promise.resolve(solidAirTables(air))
    void build.catch(() => {
      if (airTables.get(key) === build) airTables.delete(key)
    })
    tables = build
  }
  airTables.delete(key)
  airTables.set(key, tables)
  if (airTables.size > 4) airTables.delete(airTables.keys().next().value!)
  return tables.then(value => ({ key, tables: value.slice() }))
}

/** A helper's share of the land maps, or the air's tables. */
function helperMap(request: HorizonRequest | MapRequest) {
  switch (request.kind) {
    case 'horizons':
      return bakeHorizonRows(request.relief, request.width, request.height, request.first, request.end)
    case 'lava':
      return buildLava(request.input).map
    case 'glow':
      return buildSeaGlow(request.input)
    case 'tables':
      return solidAirTables(request.air)
    default:
      throw new Error('Unknown planet worker request')
  }
}

/**
 * Install the surface-worker message protocol in the current worker. Supply a factory for nested
 * helpers when bundling workers yourself.
 */
export function installPlanetSurfaceWorker(helperFactory?: () => Worker) {
  createHelper = helperFactory ?? createHelper
  if (installed) return
  installed = true
  self.onmessage = async (event: MessageEvent<Request>) => {
    try {
      const request = event.data
      if (request.kind === 'band') {
        const started = performance.now()
        const result = generateBand(request.body, request.first, request.end, request.plan)
        const transfer = [
          result.field.buffer,
          ...(result.biomes ? [result.biomes.buffer] : []),
          ...(result.biomeWeights ? [result.biomeWeights.buffer] : []),
        ]
        self.postMessage({ band: result, time: performance.now() - started }, { transfer })
        return
      }
      if (request.kind === 'air') {
        const reply = await airFor(request.air)
        self.postMessage({ data: reply }, { transfer: [reply.tables.buffer] })
        return
      }
      if (request.kind !== 'surface') {
        const map = helperMap(request)
        self.postMessage({ band: map }, { transfer: [map.buffer] })
        return
      }
      const body = parsePlanetBody(request.body)
      const started = performance.now()
      const cached = await readSurfaceCache(body)
      const read = performance.now()
      const pool = cached || helpersFailed ? [] : startHelpers(helperCount())
      // Air first: when it takes a helper, that helper starts on it before the field's plan is measured.
      const airing = isGasBody(body) || !request.air ? undefined : airFor(request.air, pool)
      // The tables can fail while field or land work is still in flight.
      void airing?.catch(() => {})
      const pending: ReturnType<typeof generate> = cached ? Promise.resolve({ data: cached, helpers: 0 }) : generate(body, pool)
      const result = await pending
      const data = result.data,
        generated = performance.now()
      // Land maps are cosmetic but cached beside the field: they cost about as much as generating it.
      const cachedLand = validLandMaps(data.land, data.width, data.height)
      const built = isGasBody(body) || cachedLand ? undefined : await land(data, body)
      if (built) data.land = built.maps
      const prepared = performance.now()
      const air = await airing
      const aired = performance.now()
      // Persist a copy in the background so the reply does not wait for IndexedDB;
      // the copy is never transferred, so its write still completes.
      if (!cached || built)
        void writeSurfaceCache({
          ...data,
          field: data.field.slice(),
          ...(data.biomes ? { biomes: data.biomes.slice() } : {}),
          ...(data.biomeWeights ? { biomeWeights: data.biomeWeights.slice() } : {}),
          ...(data.land
            ? {
                land: {
                  ...data.land,
                  rivers: data.land.rivers.slice(),
                  water: data.land.water.slice(),
                  light: data.land.light.slice(),
                  lights: data.land.lights.slice(),
                  lava: data.land.lava.slice(),
                },
              }
            : {}),
        })
      const timing: SurfaceTiming = {
        cacheRead: read - started,
        generate: cached ? 0 : generated - read,
        air: aired - prepared,
        cacheWrite: performance.now() - aired,
        cached: !!cached,
        helpers: result.helpers,
        ...(result.field ? { field: result.field } : {}),
        ...(built ? { land: built.timing } : {}),
      }
      data.air = air?.tables
      data.airKey = air?.key
      const landBuffers = data.land
        ? [data.land.rivers.buffer, data.land.water.buffer, data.land.light.buffer, data.land.lights.buffer, data.land.lava.buffer]
        : []
      self.postMessage(
        { data, timing },
        {
          transfer: [
            data.field.buffer,
            ...(data.biomes ? [data.biomes.buffer] : []),
            ...(data.biomeWeights ? [data.biomeWeights.buffer] : []),
            ...(air ? [air.tables.buffer] : []),
            ...landBuffers,
          ],
        },
      )
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : 'Planet generation failed' })
    }
  }
}
