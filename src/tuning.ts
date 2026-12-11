import * as THREE from 'three'
import { crossOriginWorker } from './crossOrigin.js'
import { isGasBody, type PlanetBody } from './generator/body.js'
import { lookMultiplier } from './surface/lookTuning.js'
import type { LandMaps } from './surface/landMaps.js'
import type { PlanetPixels } from './surface/data.js'

/** Message payload for the tuning worker rebuilding land maps. */
export type ValleyRequest = {
  field: Uint8Array<ArrayBuffer>
  biomes: Uint8Array<ArrayBuffer>
  weights: Uint8Array<ArrayBuffer>
  width: number
  height: number
  sea: number
  seed: number
  valleyStrength: number
  climateSeed: number
}

/**
 * The valley-depth tuning parameter rebakes the cosmetic land maps in a worker
 * of its own. Canonical pixels and the surface cache are never touched.
 */
export async function prepareLookMaps(planet: THREE.Mesh, body: PlanetBody, data: PlanetPixels, signal: AbortSignal) {
  const valleys = lookMultiplier('valleys')
  if (isGasBody(body) || valleys === 1 || !(planet.material instanceof THREE.ShaderMaterial)) return
  const uniforms = planet.material.uniforms
  if (!uniforms.uLandLight) return
  signal.throwIfAborted()
  // The installed canonical bytes, not the textures: a recoloured surface draws its biomes from a render target.
  if (!(data.field instanceof Uint8Array) || !data.biomes || !data.biomeWeights) throw new Error('Missing canonical solid pixels')
  const request: ValleyRequest = {
    field: new Uint8Array(data.field),
    biomes: new Uint8Array(data.biomes),
    weights: new Uint8Array(data.biomeWeights),
    width: data.width,
    height: data.height,
    sea: body.terrain.sea,
    // The surface worker's seed, so drainage and settlements match the maps they replace.
    seed: body.terrain.seed,
    valleyStrength: valleys,
    climateSeed: body.climate.seed,
  }
  const worker =
    crossOriginWorker('./tuningWorker.js', import.meta.url) ?? new Worker(new URL('./tuningWorker.js', import.meta.url), { type: 'module' })
  let timeout: ReturnType<typeof setTimeout> | undefined
  let abort!: () => void
  try {
    const land = await new Promise<LandMaps>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.throwIfAborted()
      signal.addEventListener('abort', abort, { once: true })
      timeout = setTimeout(() => reject(new Error('Valley preparation timed out')), 120000)
      worker.onmessage = (event: MessageEvent<{ land?: LandMaps; error?: string }>) => {
        if (event.data.land) resolve(event.data.land)
        else reject(new Error(event.data.error ?? 'Invalid land maps'))
      }
      worker.onerror = event => reject(new Error(event.message))
      worker.onmessageerror = () => reject(new Error('Invalid land maps'))
      worker.postMessage(request)
    })
    signal.throwIfAborted()
    for (const [name, data] of [
      ['uRivers', land.rivers],
      ['uLandWater', land.water],
      ['uLandLight', land.light],
      ['uSettlements', land.lights],
      ['uLavaMap', land.lava],
    ] as const) {
      const texture = uniforms[name]?.value
      if (!(texture instanceof THREE.DataTexture)) continue
      texture.image.data = data
      texture.needsUpdate = true
    }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    worker.terminate()
  }
}
