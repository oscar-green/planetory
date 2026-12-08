/// <reference lib="webworker" />
import { crossOriginWorker } from '../crossOrigin.js'
import { isGasBody, parsePlanetBody, type PlanetBody } from '../generator/body.js'
import type { PlanetDefinition } from '../generator/definition.js'
import { assembleBands, FIELD_HEIGHT, generateBand, generatePlanetPixels, type FieldBand } from '../generator/surfaceField.js'
import { terrainPlan, type TerrainPlan } from '../generator/tectonic.js'
import type { PlanetPixels } from './data.js'
import { airOptics, airOpticsKey, solidAirTables, type PlanetAir } from './airTables.js'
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
import { buildSeaGlow } from './seaGlow.js'
import { buildSettlements } from './settlements.js'
import { buildLava } from './lava.js'

/** A band of field rows for a helper worker; solid bands carry the world's plan. */
type BandRequest = { kind: 'band'; body: PlanetBody; first: number; end: number; plan?: TerrainPlan }
/** Rows of the land horizon bake for a helper worker. */
type HorizonRequest = { kind: 'horizons'; relief: Float32Array; width: number; height: number; first: number; end: number }
/** A world's surface; solid worlds also get the scattering tables of the air they are dressed in. */
export type SurfaceRequest = { kind: 'surface'; body: PlanetBody; air?: PlanetAir }
/** Only the scattering tables of one kind of air, for a live air edit. */
export type AirRequest = { kind: 'air'; air: PlanetAir }
/** The reply to an `AirRequest`: packed tables and their optics key. */
export type AirReply = { key: string; tables: Uint16Array<ArrayBuffer> }
type Request = SurfaceRequest | AirRequest | BandRequest | HorizonRequest
/** Per-phase worker timing, sent with every surface reply for preparation benches. */
export type SurfaceTiming = {
  cacheRead: number
  generate: number
  cacheWrite: number
  cached: boolean
  helpers: number
  land?: LandTiming
}

let installed = false
// Nested helper workers split a field into row bands. They are created on the
// first generation (while the plan is measured) and reused; browsers without
// nested workers (Safari before 15.5) generate on this worker instead.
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
      helpersFailed = true
    }
  return helpersFailed ? [] : helpers.slice(0, count)
}
function band<T>(worker: Worker, request: BandRequest | HorizonRequest) {
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ band?: T; error?: string }>) =>
      event.data.band ? resolve(event.data.band) : reject(new Error(event.data.error ?? 'Band failed'))
    worker.onerror = worker.onmessageerror = () => reject(new Error('Band worker failed'))
    worker.postMessage(request)
  })
}
async function generate(body: PlanetBody): Promise<{ data: PlanetPixels; helpers: number }> {
  const pool = helpersFailed ? [] : startHelpers(helperCount())
  if (pool.length < 2) return { data: generatePlanetPixels(body), helpers: 0 }
  const plan = isGasBody(body) ? undefined : terrainPlan(body)
  const rows = Math.ceil(FIELD_HEIGHT / pool.length)
  try {
    const bands = await Promise.all(
      pool.map((worker, index) =>
        band<FieldBand>(worker, { kind: 'band', body, first: index * rows, end: Math.min(FIELD_HEIGHT, (index + 1) * rows), plan }),
      ),
    )
    return { data: assembleBands(body, bands), helpers: pool.length }
  } catch {
    // A helper that cannot start or fails: never use helpers again on this worker.
    helpersFailed = true
    for (const worker of helpers.splice(0)) worker.terminate()
    return { data: generatePlanetPixels(body), helpers: 0 }
  }
}

/**
 * Cosmetic land maps for a solid world: drainage and relief here, the horizon
 * bake split across the helpers that generated the field (or here without them).
 */
async function land(data: PlanetPixels, body: PlanetDefinition) {
  const started = performance.now()
  const field = data.field as Uint8Array,
    biomes = data.biomes!,
    sea = body.terrain.sea
  const { rivers, water, shading, smooth, filled, outflow } = buildDrainage(field, biomes, data.width, data.height, sea, body.terrain.seed)
  const drained = performance.now()
  const relief = shadingRelief(shading, sea)
  const pool = helpersFailed ? [] : helpers.slice(0, helperCount())
  const rows = Math.ceil(LIGHT_TILE_HEIGHT / Math.max(1, pool.length))
  const local = () => [{ first: 0, end: LIGHT_TILE_HEIGHT, rows: bakeHorizonRows(relief, data.width, data.height, 0, LIGHT_TILE_HEIGHT) }]
  // Helpers bake horizons while this worker settles the world for its night lights.
  const helped =
    pool.length < 2
      ? undefined
      : Promise.all(
          pool.map((worker, index) => {
            const first = index * rows,
              end = Math.min(LIGHT_TILE_HEIGHT, first + rows)
            const request: HorizonRequest = { kind: 'horizons', relief, width: data.width, height: data.height, first, end }
            return band<Uint8Array>(worker, request).then(value => ({ first, end, rows: value }))
          }),
        )
  void helped?.catch(() => {})
  const { width, height } = data
  const weights = data.biomeWeights!
  const lights = buildSettlements({ field, biomes, weights, rivers, smooth, width, height, sea, seed: body.terrain.seed }).map
  const glow = buildSeaGlow({
    smooth,
    outflow,
    width,
    height,
    sea,
    seed: body.terrain.seed,
    tileWidth: LIGHT_WIDTH,
    tileHeight: LIGHT_TILE_HEIGHT,
  })
  const settled = performance.now()
  const lava = buildLava({ field, biomes, smooth, filled, width, height, sea, seed: body.terrain.seed }).map
  const erupted = performance.now()
  let bands: { first: number; end: number; rows: Uint8Array }[]
  if (!helped) bands = local()
  else
    try {
      bands = await helped
    } catch {
      helpersFailed = true
      for (const worker of helpers.splice(0)) worker.terminate()
      bands = local()
    }
  const maps: LandMaps = {
    version: LAND_MAPS_VERSION,
    rivers,
    water,
    light: assembleLight(bands, reliefTile(shading, data.width, data.height, sea), glow),
    lights,
    lava,
  }
  // Horizons overlap the settlements and lava on helpers; this is the wait after them.
  const timing = {
    drainage: drained - started,
    settlements: settled - drained,
    lava: erupted - settled,
    horizons: performance.now() - erupted,
  }
  return { maps, timing }
}

// A reused worker builds each kind of air once. A colour drag passes through
// many kinds at about 0.5 MB each, so only the most recent few are kept.
const airTables = new Map<string, Uint16Array<ArrayBuffer>>()

function airFor(air: PlanetAir): AirReply {
  const key = airOpticsKey(airOptics(air))
  const tables = airTables.get(key) ?? solidAirTables(air)
  airTables.delete(key)
  airTables.set(key, tables)
  if (airTables.size > 4) airTables.delete(airTables.keys().next().value!)
  return { key, tables: tables.slice() }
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
      if ('kind' in request && request.kind === 'band') {
        const result = generateBand(request.body, request.first, request.end, request.plan)
        const transfer = [
          result.field.buffer,
          ...(result.biomes ? [result.biomes.buffer] : []),
          ...(result.biomeWeights ? [result.biomeWeights.buffer] : []),
        ]
        self.postMessage({ band: result }, { transfer })
        return
      }
      if ('kind' in request && request.kind === 'horizons') {
        const rows = bakeHorizonRows(request.relief, request.width, request.height, request.first, request.end)
        self.postMessage({ band: rows }, { transfer: [rows.buffer] })
        return
      }
      if (request.kind === 'air') {
        const reply = airFor(request.air)
        self.postMessage({ data: reply }, { transfer: [reply.tables.buffer] })
        return
      }
      if (request.kind !== 'surface') throw new Error('Unknown planet worker request')
      const body = parsePlanetBody(request.body)
      const started = performance.now()
      const cached = await readSurfaceCache(body)
      const read = performance.now()
      const pending = cached ? Promise.resolve({ data: cached, helpers: 0 }) : generate(body)
      // Helpers build terrain while their owner prepares air, off the main thread.
      const air = isGasBody(body) || !request.air ? undefined : airFor(request.air)
      const result = await pending
      const data = result.data,
        generated = performance.now()
      // Land maps are cosmetic but cached beside the field: they cost about as much as generating it.
      const cachedLand = validLandMaps(data.land, data.width, data.height)
      const built = isGasBody(body) || cachedLand ? undefined : await land(data, body)
      if (built) data.land = built.maps
      const prepared = performance.now()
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
        cacheWrite: performance.now() - prepared,
        cached: !!cached,
        helpers: result.helpers,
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
