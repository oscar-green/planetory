import type { PlanetDefinition } from './definition.js'
import { serializePlanetDefinition } from './definition.js'
import { fbm, mix } from './noise.js'
import type { Direction } from './topology.js'
import {
  Batch,
  biomeWeights,
  byte,
  cachedTerrainPlan,
  iceCover,
  linearColour,
  placePoints,
  surface,
  type BiomeWeights,
} from './tectonic.js'
import { buildSurfaceField } from './surfaceField.js'

export { byte, linearColour, type BiomeWeights }

/**
 * Packed solid geography. When present, `biomeWeights` stores eight bytes per
 * texel in the same row order as `biomes`: snow, tundra, rock, desert, grass,
 * forest, jungle, then one unused byte. The seven weights sum to about 255.
 */
export type Field = {
  width: number
  height: number
  pixels: Uint8Array<ArrayBuffer>
  /** Missing on historical lab fields means the original bilinear sampling. */
  sampling?: 'linear' | 'cubic'
  /** RGB = linear-light surface colour, A = ice coverage (including non-buildable sea ice). */
  biomes?: Uint8Array<ArrayBuffer>
  /**
   * Eight bytes per texel: the weights of snow, tundra, rock, desert, grass,
   * forest and jungle that mix `biomes`' colour (summing to about 255), then
   * one unused. Lets a renderer recolour the land without generating again.
   */
  biomeWeights?: Uint8Array<ArrayBuffer>
  key?: string
}
/** Legacy field input. Supply a resolved definition for current canonical generation. */
export type LegacySurfaceRecipe = { seed: number; scale: number; quality: number; definition?: PlanetDefinition }
/** Row count of historical lab fields. New applications should use versioned definitions. */
export const LEGACY_CANONICAL_HEIGHT = 128
/** Return the canonical identity of a definition-backed or historical field recipe. */
export function surfaceFieldKey(r: Pick<LegacySurfaceRecipe, 'seed' | 'scale' | 'definition'>): string {
  return r.definition ? serializePlanetDefinition(r.definition) : `legacy-lab-v1:${r.seed}:${r.scale}:128:linear`
}
/** Historical generation is frozen, including its 128-row placement geography. */
export function legacySample(n: Direction, seed: number, scale: number): readonly number[] {
  const warp = fbm(n, 2.1, seed ^ 0x873593, 2) - 0.5
  const warped: Direction = [n[0] + warp * 0.28, n[1] - warp * 0.16, n[2] + warp * 0.22]
  const elevation = fbm(warped, scale, seed, 6)
  const ridge = 1 - Math.abs(fbm(n, scale * 2.7, seed ^ 0x26591, 3) * 2 - 1)
  return [
    (elevation - 0.5) * 1.65 + 0.5 + (ridge - 0.65) * 0.1,
    fbm(n, 5.3, seed ^ 0x64153, 3),
    ridge,
    fbm([n[0] + warp * 0.7, n[1], n[2] - warp * 0.6], 5.4, seed ^ 0x748231, 5),
  ]
}
/** Unrounded elevation, temperature, moisture, ridge, cloud, ice and biome weights. */
export type SurfaceSample = {
  elevation: number
  temperature: number
  moisture: number
  ridge: number
  cloud: number
  ice: number
  weights: BiomeWeights
}
/**
 * Sample the unrounded surface at many unit directions in input order.
 * Shares one terrain plan and bounds temporary storage even for large surveys.
 */
export function samplePlanetPoints(def: PlanetDefinition, points: readonly Direction[]): SurfaceSample[] {
  if (!points.length) return []
  const plan = cachedTerrainPlan(def),
    sea = def.terrain.sea
  const batch = new Batch(Math.min(1024, points.length))
  const samples: SurfaceSample[] = []
  for (let first = 0; first < points.length; first += batch.capacity) {
    const chunk = points.length <= batch.capacity ? points : points.slice(first, first + batch.capacity)
    placePoints(plan, batch, chunk)
    surface(plan, batch, chunk.length)
    for (let i = 0; i < chunk.length; i++) {
      const elevation = batch.elevation[i],
        temperature = batch.temperature[i]
      samples.push({
        elevation,
        temperature,
        moisture: batch.moisture[i],
        ridge: batch.ridge[i],
        cloud: batch.cloud[i],
        ice: iceCover(temperature),
        weights: biomeWeights(temperature, batch.moisture[i], Math.max(0, (elevation - sea) / (1 - sea)), batch.ridge[i]),
      })
    }
  }
  return samples
}
/**
 * Sample the generator's unrounded surface at one direction; packed-field reconstruction can
 * differ by byte rounding.
 */
export const samplePlanet = (def: PlanetDefinition, n: Direction): SurfaceSample => samplePlanetPoints(def, [n])[0]
/** Capture this preview's palette; later authoring edits create a new sampler. */
export function createBiomeColourSampler(palette: PlanetDefinition['palette']) {
  const prepared = Object.fromEntries(Object.entries(palette).map(([name, hex]) => [name, linearColour(hex)]))
  return (sample: SurfaceSample): readonly [number, number, number] => {
    const colour = [0, 0, 0]
    for (const name of Object.keys(sample.weights) as (keyof BiomeWeights)[]) {
      const rgb = prepared[name]
      for (let k = 0; k < 3; k++) colour[k] += rgb[k] * sample.weights[name]
    }
    return colour as unknown as readonly [number, number, number]
  }
}
/** The generated buffer is the geography, not an LOD. A definition selects the canonical generator. */
export function* buildField(r: LegacySurfaceRecipe): Generator<void, Field> {
  if (r.definition) return yield* buildSurfaceField(r.definition)
  if (
    ![128, 256, 512].includes(r.quality) ||
    !Number.isInteger(r.seed) ||
    r.seed < 0 ||
    r.seed > 0xffffffff ||
    !Number.isFinite(r.scale) ||
    r.scale < 1.5 ||
    r.scale > 7
  )
    throw new Error('Invalid surface recipe')
  // Historical lab fields: frozen bilinear 128-row geography.
  const height = LEGACY_CANONICAL_HEIGHT,
    width = height * 2
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const latitude = ((y + 0.5) / height - 0.5) * Math.PI,
      cy = Math.cos(latitude),
      ny = Math.sin(latitude)
    for (let x = 0; x < width; x++) {
      const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2
      const channels = legacySample([cy * Math.cos(longitude), ny, cy * Math.sin(longitude)], r.seed, r.scale)
      for (let channel = 0; channel < 4; channel++) pixels[(y * width + x) * 4 + channel] = byte(channels[channel])
    }
    if (y % 8 === 7) yield
  }
  return { width, height, pixels, sampling: 'linear', key: surfaceFieldKey(r) }
}
/** Synchronous worker/lab entry point; servers can yield between bounded row batches. */
export function generateField(r: LegacySurfaceRecipe): Field {
  const builder = buildField(r)
  let step = builder.next()
  while (!step.done) step = builder.next()
  return step.value
}
/** B-spline weights mirrored by the shader's four bilinear taps. Never allow overshoot. */
export function cubicWeights(f: number): readonly number[] {
  return [(1 - f) ** 3 / 6, (3 * f * f * f - 6 * f * f + 4) / 6, (-3 * f * f * f + 3 * f * f + 3 * f + 1) / 6, (f * f * f) / 6]
}
/**
 * Reconstruct a packed field channel at a unit direction, wrapping longitude and clamping
 * latitude.
 */
export function sampleField(field: Field, n: Direction, channel = 0): number {
  const u = Math.atan2(n[2], n[0]) / (2 * Math.PI) + 0.5
  const v = Math.asin(Math.max(-1, Math.min(1, n[1]))) / Math.PI + 0.5
  const x = u * field.width - 0.5,
    y = v * field.height - 0.5,
    ix = Math.floor(x),
    iy = Math.floor(y)
  const at = (dx: number, dy: number) =>
    field.pixels[
      (Math.max(0, Math.min(field.height - 1, iy + dy)) * field.width + ((((ix + dx) % field.width) + field.width) % field.width)) * 4 +
        channel
    ] / 255
  if (field.sampling !== 'cubic') return mix(mix(at(0, 0), at(1, 0), x - ix), mix(at(0, 1), at(1, 1), x - ix), y - iy)
  const wx = cubicWeights(x - ix),
    wy = cubicWeights(y - iy)
  let result = 0
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) result += at(col - 1, row - 1) * wx[col] * wy[row]
  return result
}
/** Unique buffers only: fields may share the same canonical data within a worker reply. */
export function fieldTransfers(field: Field): ArrayBuffer[] {
  return [
    ...new Set([
      field.pixels.buffer,
      ...(field.biomes ? [field.biomes.buffer] : []),
      ...(field.biomeWeights ? [field.biomeWeights.buffer] : []),
    ]),
  ]
}
