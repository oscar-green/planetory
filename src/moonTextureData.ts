import { fbm } from './planetNoise.js'

export const MOON_TEXTURE_HEIGHT = 64
export const MOON_TEXTURE_WIDTH = MOON_TEXTURE_HEIGHT * 2
/* Feature sizes go up as the resolution comes down — detail finer than a texel
   is not detail, it is noise. */
const MOON_TERRAIN_FREQUENCY = 2.8
const MOON_DETAIL_FREQUENCY = 8
const MOON_CRATERS_MIN = 7
const MOON_CRATERS_RANGE = 11

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function createMoonTextureRecipe(random: () => number, tint: { r: number; g: number; b: number }) {
  const terrainSeed = Math.floor(random() * 0x7fffffff) | 0
  const detailSeed = Math.floor(random() * 0x7fffffff) | 0
  const mariaSeed = Math.floor(random() * 0x7fffffff) | 0
  // How much of the body is covered by dark, smooth flood plains.
  const mariaLevel = 0.42 + random() * 0.16
  const craters = Array.from({ length: MOON_CRATERS_MIN + Math.floor(random() * MOON_CRATERS_RANGE) }, () => ({
    u: random(),
    v: 0.08 + random() * 0.84,
    // Weighted small, but floored where a crater would fall under a texel.
    radius: 0.035 + random() ** 2 * 0.075,
    depth: 0.25 + random() * 0.4,
  }))

  return { terrainSeed, detailSeed, mariaSeed, mariaLevel, craters, tint: { r: tint.r, g: tint.g, b: tint.b } }
}

/** Seeded inputs and dimensions for procedural moon texture generation. */
export type MoonTextureRecipe = ReturnType<typeof createMoonTextureRecipe>
export type MoonPixels = { key: string; width: number; height: number; field: Uint8Array<ArrayBuffer> }

/** Generate a moon texture's pixel data synchronously from its recipe. */
export function generateMoonPixels(recipe: MoonTextureRecipe): MoonPixels {
  const { terrainSeed, detailSeed, mariaSeed, mariaLevel, craters, tint } = recipe
  const width = MOON_TEXTURE_WIDTH,
    height = MOON_TEXTURE_HEIGHT
  const data = new Uint8Array(width * height * 4)
  const longitudeCos = new Float64Array(width),
    longitudeSin = new Float64Array(width)
  for (let x = 0; x < width; x += 1) {
    const longitude = ((x + 0.5) / width) * Math.PI * 2
    longitudeCos[x] = Math.cos(longitude)
    longitudeSin[x] = Math.sin(longitude)
  }
  for (let y = 0; y < height; y += 1) {
    const latitude = (0.5 - (y + 0.5) / height) * Math.PI
    const cosLatitude = Math.cos(latitude)
    const ny = Math.sin(latitude)
    const v = (y + 0.5) / height
    // A vertical lower bound rejects distant craters once per row. Leave a
    // rounding margin at the edge; the original radial cutoff remains below.
    const rowCraters = craters.filter(crater => !(Math.abs(v - crater.v) / crater.radius > 1.3 + 8 * Number.EPSILON))

    for (let x = 0; x < width; x += 1) {
      // Sampled on the sphere, like the planet's map: seamless across the date
      // line and free of the pinching a flat lattice gives at the poles.
      const nx = cosLatitude * longitudeCos[x]
      const nz = cosLatitude * longitudeSin[x]

      const terrain = fbm(nx * MOON_TERRAIN_FREQUENCY, ny * MOON_TERRAIN_FREQUENCY, nz * MOON_TERRAIN_FREQUENCY, terrainSeed, 3)
      const detail = fbm(nx * MOON_DETAIL_FREQUENCY, ny * MOON_DETAIL_FREQUENCY, nz * MOON_DETAIL_FREQUENCY, detailSeed, 2)
      const maria = fbm(nx * 2.1, ny * 2.1, nz * 2.1, mariaSeed, 2)

      let shade = 0.74 + (terrain - 0.5) * 0.34 + (detail - 0.5) * 0.22
      if (maria < mariaLevel) {
        // Flooded basins are darker and noticeably smoother than the highlands.
        const depth = (mariaLevel - maria) / mariaLevel
        shade -= depth * 0.3
        shade += (0.5 - detail) * depth * 0.14
      }

      const u = (x + 0.5) / width
      for (const crater of rowCraters) {
        const du = Math.abs(u - crater.u)
        /*
         * Shortest way around the seam, put into the same units as the
         * latitude step: u spans a full turn where v spans a half, so it needs
         * doubling before the two can be compared, and narrowing by the cosine
         * toward the poles where longitude is stretched out. Without the
         * doubling every crater comes out an ellipse twice as wide as it is
         * tall, which is what made them read as smears.
         */
        const wrapped = Math.min(du, 1 - du) * 2 * Math.max(0.25, cosLatitude)
        const distance = Math.hypot(wrapped, v - crater.v) / crater.radius
        if (distance > 1.3) continue
        shade *= distance < 0.8 ? 1 - crater.depth * (1 - distance * 0.55) : 1 + crater.depth * 0.4 * (1 - Math.abs(distance - 1) * 3.4)
      }

      shade = clamp(shade, 0.06, 1.3)
      const offset = (y * width + x) * 4
      data[offset] = clamp(tint.r * shade, 0, 1) * 255
      data[offset + 1] = clamp(tint.g * shade, 0, 1) * 255
      data[offset + 2] = clamp(tint.b * shade, 0, 1) * 255
      // Colour and bump share RGB; the moon remains opaque.
      data[offset + 3] = 255
    }
  }

  return { key: JSON.stringify(recipe), width, height, field: data }
}

export function validMoonPixels(value: unknown, recipe: MoonTextureRecipe): value is MoonPixels {
  if (!value || typeof value !== 'object') return false
  const data = value as MoonPixels
  return (
    data.key === JSON.stringify(recipe) &&
    data.width === MOON_TEXTURE_WIDTH &&
    data.height === MOON_TEXTURE_HEIGHT &&
    data.field instanceof Uint8Array &&
    data.field.length === MOON_TEXTURE_WIDTH * MOON_TEXTURE_HEIGHT * 4
  )
}
