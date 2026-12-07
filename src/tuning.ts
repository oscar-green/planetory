import * as THREE from 'three'
import { crossOriginWorker } from './crossOrigin.js'
import { isGasBody, type PlanetBody } from './generator/body.js'
import { lookMultiplier } from './surface/lookTuning.js'
import type { LandMaps } from './surface/landMaps.js'
import { settlementPalette, type SettlementPalette } from './surface/settlements.js'

/** Message payload for the tuning worker rebuilding land maps. */
export type ValleyRequest = {
  field: Uint8Array<ArrayBuffer>
  biomes: Uint8Array<ArrayBuffer>
  width: number
  height: number
  sea: number
  seed: number
  valleyStrength: number
  palette: SettlementPalette
}

/**
 * The valley-depth tuning parameter rebakes the cosmetic land maps in a worker
 * of its own. Canonical pixels and the surface cache are never touched.
 */
export async function prepareLookMaps(planet: THREE.Mesh, body: PlanetBody) {
  const valleys = lookMultiplier('valleys')
  if (isGasBody(body) || valleys === 1 || !(planet.material instanceof THREE.ShaderMaterial)) return
  const uniforms = planet.material.uniforms
  if (!uniforms.uField || !uniforms.uBiomes || !uniforms.uLandLight) return
  const field = uniforms.uField.value as THREE.DataTexture,
    biomes = uniforms.uBiomes.value as THREE.DataTexture
  if (!(field.image.data instanceof Uint8Array) || !(biomes.image.data instanceof Uint8Array))
    throw new Error('Missing canonical solid pixels')
  const request: ValleyRequest = {
    field: new Uint8Array(field.image.data),
    biomes: new Uint8Array(biomes.image.data),
    width: field.image.width,
    height: field.image.height,
    sea: body.terrain.sea,
    // The surface worker's seed, so drainage and settlements match the maps they replace.
    seed: body.terrain.seed,
    valleyStrength: valleys,
    palette: settlementPalette(body.palette),
  }
  const worker =
    crossOriginWorker('./tuningWorker.js', import.meta.url) ?? new Worker(new URL('./tuningWorker.js', import.meta.url), { type: 'module' })
  try {
    const land = await new Promise<LandMaps>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Valley preparation timed out')), 120000)
      worker.onmessage = (event: MessageEvent<{ land?: LandMaps; error?: string }>) => {
        clearTimeout(timeout)
        if (event.data.land) resolve(event.data.land)
        else reject(new Error(event.data.error ?? 'Invalid land maps'))
      }
      worker.onerror = event => {
        clearTimeout(timeout)
        reject(new Error(event.message))
      }
      worker.postMessage(request)
    })
    for (const [name, data] of [
      ['uRivers', land.rivers],
      ['uLandWater', land.water],
      ['uLandLight', land.light],
      ['uSettlements', land.lights],
      ['uSeaGlow', land.glow],
    ] as const) {
      const texture = uniforms[name]?.value
      if (!(texture instanceof THREE.DataTexture)) continue
      texture.image.data = data
      texture.needsUpdate = true
    }
  } finally {
    worker.terminate()
  }
}
