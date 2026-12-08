/**
 * Canonical surface fields, generated in rows so the work can be split into
 * bands across helper workers and joined byte for byte.
 *
 * Solid worlds: `tectonic.ts` measures a plan once; each band evaluates its rows
 * from that plan. Gas worlds: the pinned `gas-weather-f16-v1` weather, evaluated
 * a whole row per noise octave (same operations in the same order as
 * `gasWeatherAt`, so the bytes are identical).
 */
import { parsePlanetDefinition, type PlanetDefinition } from './definition.js'
import { isGasBody, parsePlanetBody, planetBodyKey, type PlanetBody } from './body.js'
import type { Field } from './geography.js'
import { gasHalf } from './gasWeather.js'
import { GAS_MAP_HEIGHT, GAS_MAP_WIDTH, parseGasGiant, type GasGiantDefinition } from './gasDefinition.js'
import { fbmRow } from './noise.js'
import {
  Batch,
  biomeWeights,
  byte,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  iceCover,
  linearColour,
  longitudeTable,
  placeRow,
  surface,
  terrainPlan,
  type TerrainPlan,
} from './tectonic.js'

export { FIELD_HEIGHT, FIELD_WIDTH }
/** The land biomes in the order of the colour mix and of the weight bytes. */
export const BIOMES = ['snow', 'tundra', 'rock', 'desert', 'grass', 'forest', 'jungle'] as const
/** Bytes per texel of the biome weights: the seven `BIOMES` and one unused. */
export const BIOME_WEIGHT_BYTES = 8

/** The biome colour mix of `biomeWeights` into `out` (linear RGB), and its weights into `weights`. */
function blendBiomes(
  temperature: number,
  moisture: number,
  altitude: number,
  ridge: number,
  palette: Float64Array,
  out: Float64Array,
  weights: Float64Array,
) {
  const w = biomeWeights(temperature, moisture, altitude, ridge)
  weights[0] = w.snow
  weights[1] = w.tundra
  weights[2] = w.rock
  weights[3] = w.desert
  weights[4] = w.grass
  weights[5] = w.forest
  weights[6] = w.jungle
  out[0] = out[1] = out[2] = 0
  for (let k = 0; k < 7; k++) {
    out[0] += palette[k * 3] * weights[k]
    out[1] += palette[k * 3 + 1] * weights[k]
    out[2] += palette[k * 3 + 2] * weights[k]
  }
}

/**
 * The seven weights as bytes at `at`, rounded so they sum to 255 (largest
 * remainder): a recolour from them then stays within a byte of the baked mix.
 */
function weightBytes(weight: Float64Array, out: Uint8Array, at: number) {
  let sum = 0
  for (let k = 0; k < 7; k++) sum += out[at + k] = byte(weight[k])
  for (; sum !== 255; sum += Math.sign(255 - sum)) {
    const step = Math.sign(255 - sum)
    let best = 0,
      error = -Infinity
    for (let k = 0; k < 7; k++) {
      const e = (weight[k] * 255 - out[at + k]) * step
      if (e > error) {
        best = k
        error = e
      }
    }
    out[at + best] += step
  }
}

/** Rows [first, end) of a solid field into band buffers that start at row `first`. */
export function solidRows(
  plan: TerrainPlan,
  first: number,
  end: number,
  pixels: Uint8Array = new Uint8Array((end - first) * FIELD_WIDTH * 4),
  biomes: Uint8Array = new Uint8Array(pixels.length),
  weights: Uint8Array = new Uint8Array(pixels.length * 2),
) {
  const definition = plan.definition,
    sea = definition.terrain.sea
  const palette = Float64Array.from(BIOMES.flatMap(name => linearColour(definition.palette[name])))
  const { cos, sin } = longitudeTable()
  const batch = new Batch(FIELD_WIDTH),
    colour = new Float64Array(3),
    weight = new Float64Array(7)
  for (let y = first; y < end; y++) {
    placeRow(plan, batch, y, cos, sin)
    surface(plan, batch, FIELD_WIDTH)
    let i = (y - first) * FIELD_WIDTH * 4
    for (let x = 0; x < FIELD_WIDTH; x++, i += 4) {
      const elevation = batch.elevation[x],
        temperature = batch.temperature[x]
      blendBiomes(temperature, batch.moisture[x], Math.max(0, (elevation - sea) / (1 - sea)), batch.ridge[x], palette, colour, weight)
      pixels[i] = byte(elevation)
      pixels[i + 1] = byte(batch.moisture[x])
      pixels[i + 2] = byte(batch.ridge[x])
      pixels[i + 3] = byte(batch.cloud[x])
      biomes[i] = byte(colour[0])
      biomes[i + 1] = byte(colour[1])
      biomes[i + 2] = byte(colour[2])
      biomes[i + 3] = byte(iceCover(temperature))
      weightBytes(weight, weights, i * 2)
    }
  }
  return { pixels, biomes, weights }
}

/** Collapse the last half-texel at each pole to one value shared by every longitude: no pole seam. */
export function collapseSolidPoles(width: number, height: number, pixels: Uint8Array, biomes: Uint8Array, weights?: Uint8Array) {
  for (const y of [0, 1, height - 2, height - 1])
    for (const data of weights ? [pixels, biomes, weights] : [pixels, biomes]) {
      const channels = data.length / (width * height)
      for (let channel = 0; channel < channels; channel++) {
        let total = 0
        for (let x = 0; x < width; x++) total += data[(y * width + x) * channels + channel]
        const value = Math.round(total / width)
        for (let x = 0; x < width; x++) data[(y * width + x) * channels + channel] = value
      }
    }
}

/**
 * The canonical solid field, yielding between row batches so a server can
 * interleave other work. The generated buffer is the geography, not an LOD.
 */
export function* buildSurfaceField(input: PlanetDefinition): Generator<void, Field> {
  const definition = parsePlanetDefinition(input)
  const plan = terrainPlan(definition)
  yield
  const pixels = new Uint8Array(FIELD_WIDTH * FIELD_HEIGHT * 4),
    biomes = new Uint8Array(pixels.length),
    weights = new Uint8Array(pixels.length * 2)
  for (let y = 0; y < FIELD_HEIGHT; y += 16) {
    const end = Math.min(FIELD_HEIGHT, y + 16)
    solidRows(
      plan,
      y,
      end,
      pixels.subarray(y * FIELD_WIDTH * 4, end * FIELD_WIDTH * 4),
      biomes.subarray(y * FIELD_WIDTH * 4, end * FIELD_WIDTH * 4),
      weights.subarray(y * FIELD_WIDTH * 8, end * FIELD_WIDTH * 8),
    )
    yield
  }
  collapseSolidPoles(FIELD_WIDTH, FIELD_HEIGHT, pixels, biomes, weights)
  return {
    width: FIELD_WIDTH,
    height: FIELD_HEIGHT,
    pixels,
    biomes,
    biomeWeights: weights,
    sampling: 'cubic',
    key: planetBodyKey(definition),
  }
}
/**
 * Generate the full canonical solid field synchronously. Run in a worker for interactive
 * applications.
 */
export function generateSurfaceField(definition: PlanetDefinition): Field {
  const builder = buildSurfaceField(definition)
  let step = builder.next()
  while (!step.done) step = builder.next()
  return step.value
}

/** Rows [first, end) of gas weather (binary16, four channels) into a band buffer. */
export function gasRows(
  definition: GasGiantDefinition,
  first: number,
  end: number,
  pixels: Uint16Array = new Uint16Array((end - first) * GAS_MAP_WIDTH * 4),
) {
  const width = GAS_MAP_WIDTH,
    height = GAS_MAP_HEIGHT
  const { cos, sin } = longitudeTable(width)
  const row = () => new Float64Array(width)
  const PX = row(),
    PY = row(),
    PZ = row(),
    broad = row(),
    eddies = row(),
    fine = row(),
    accent = row()
  for (let r = first; r < end; r++) {
    const latitude = ((r + 0.5) / height - 0.5) * Math.PI,
      y = Math.sin(latitude),
      c = Math.cos(latitude)
    PY.fill(y)
    for (let x = 0; x < width; x++) {
      PX[x] = c * cos[x]
      PZ[x] = c * sin[x]
    }
    fbmRow(broad, PX, PY, PZ, width, 3.7, definition.flowSeed, 3)
    fbmRow(eddies, PX, PY, PZ, width, 17.0, definition.flowSeed ^ 0x46de, 4)
    fbmRow(fine, PX, PY, PZ, width, 80, definition.detailSeed, 3)
    fbmRow(accent, PX, PY, PZ, width, 2.6, definition.detailSeed ^ 0x1582, 2)
    let i = (r - first) * width * 4
    for (let x = 0; x < width; x++, i += 4) {
      pixels[i] = gasHalf(broad[x])
      pixels[i + 1] = gasHalf(eddies[x])
      pixels[i + 2] = gasHalf(fine[x])
      pixels[i + 3] = gasHalf(accent[x])
    }
  }
  return pixels
}

/** Worker-ready packed planet data, with canonical identity and optional prepared maps. */
export type PlanetPixels = {
  key: string
  width: number
  height: number
  field: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>
  biomes?: Uint8Array<ArrayBuffer>
  /** Solid worlds: the seven land biome weights of `biomes` (see `Field.biomeWeights`). */
  biomeWeights?: Uint8Array<ArrayBuffer>
}

/** A whole field on this thread. No graphics-quality input: this data is the construction geography. */
export function generatePlanetPixels(input: PlanetBody): PlanetPixels {
  const body = parsePlanetBody(input)
  const key = planetBodyKey(body)
  if (isGasBody(body)) {
    const field = gasRows(parseGasGiant(body), 0, GAS_MAP_HEIGHT)
    return { key, width: GAS_MAP_WIDTH, height: GAS_MAP_HEIGHT, field: field as Uint16Array<ArrayBuffer> }
  }
  const field = generateSurfaceField(body)
  return { key, width: field.width, height: field.height, field: field.pixels, biomes: field.biomes!, biomeWeights: field.biomeWeights! }
}

/** One band of rows, computed independently of every other band. Solid bands take the world's plan. */
export type FieldBand = { first: number; end: number; field: Uint8Array | Uint16Array; biomes?: Uint8Array; biomeWeights?: Uint8Array }
/** Generate a bounded row range for a resolved body; join with `assembleBands`. */
export function generateBand(input: PlanetBody, first: number, end: number, plan?: TerrainPlan): FieldBand {
  const body = parsePlanetBody(input)
  if (!Number.isInteger(first) || !Number.isInteger(end) || first < 0 || end > FIELD_HEIGHT || first >= end) throw new Error('Invalid band')
  if (isGasBody(body)) return { first, end, field: gasRows(parseGasGiant(body), first, end) }
  if (!plan || plan.definition.id !== body.id || planetBodyKey(plan.definition) !== planetBodyKey(body))
    throw new Error('Band plan does not match its world')
  const { pixels, biomes, weights } = solidRows(plan, first, end)
  return { first, end, field: pixels, biomes, biomeWeights: weights }
}
/** Join bands covering every row, then apply the solid pole collapse. Same bytes as one pass. */
export function assembleBands(input: PlanetBody, bands: FieldBand[]): PlanetPixels {
  const body = parsePlanetBody(input)
  const key = planetBodyKey(body),
    width = FIELD_WIDTH,
    height = FIELD_HEIGHT,
    stride = width * 4
  const covered = new Uint8Array(height)
  const gas = isGasBody(body)
  const field = gas ? new Uint16Array(height * stride) : new Uint8Array(height * stride)
  const biomes = gas ? undefined : new Uint8Array(height * stride),
    weights = gas ? undefined : new Uint8Array(height * stride * 2)
  for (const band of bands) {
    field.set(band.field, band.first * stride)
    if (biomes) biomes.set(band.biomes!, band.first * stride)
    if (weights) weights.set(band.biomeWeights!, band.first * stride * 2)
    covered.fill(1, band.first, band.end)
  }
  if (covered.includes(0)) throw new Error('Missing field rows')
  if (biomes) collapseSolidPoles(width, height, field as Uint8Array, biomes, weights)
  return gas
    ? { key, width, height, field: field as Uint16Array<ArrayBuffer> }
    : {
        key,
        width,
        height,
        field: field as Uint8Array<ArrayBuffer>,
        biomes: biomes as Uint8Array<ArrayBuffer>,
        biomeWeights: weights as Uint8Array<ArrayBuffer>,
      }
}
