import { fbm } from '../generator/noise.js'
import { blur } from './grid.js'

/*
 * A baked sea-glow map for bioluminescent seas, derived once from a solid
 * world's canonical height and drainage in the surface worker. Presentation
 * only: nothing here changes height, land/water or placement.
 *
 * The glow is an ecosystem fed by the land:
 * 1. Sources: the rain-weighted runoff every coastal water cell receives from
 *    the land draining into it (landMaps.ts). River mouths are strong sources,
 *    dry and short catchments weak ones.
 * 2. Plumes: parcels leave each mouth as a jet, fan out, and are turned by a
 *    coastal current that keeps the coast on its right in the north and its
 *    left in the south (as river plumes do) and bent by seeded eddies, fading
 *    as they go. Bigger rivers send more parcels further. Each parcel deposits
 *    its glow, its travel distance (age, which the shader uses to send tidal
 *    pulses down the plumes) and its heading along its path. The trickle off
 *    short coastal slopes only spreads a little.
 * 3. Habitat, at field resolution: sheltered bays and lagoons (land on most
 *    sides) and wide shallow shelves hold the glow; deep water and exposed,
 *    steep coasts let it go.
 * 4. Bake (RGBA8, filtered): R = sqrt(mean glow), G = travel, B/A = the
 *    plumes' heading, or away from them the current (east, north), in texels
 *    per step. Land near the coast takes its water neighbours' glow so
 *    filtering does not dim it where it crosses a shore.
 */

/** Travel distance (field texels) at full scale in the G channel. */
export const GLOW_AGE_RANGE = 96
/** Heading (texels per step) at full scale in B and A. */
export const GLOW_FLOW_RANGE = 2

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export type SeaGlowInput = {
  /** Height (field units) at texel centres and the runoff into each water cell (landMaps.ts). */
  smooth: Float32Array
  outflow: Float32Array
  width: number
  height: number
  sea: number
  seed: number
}

export function buildSeaGlow({ smooth, outflow, width, height, sea, seed }: SeaGlowInput) {
  const count = width * height
  const water = new Uint8Array(count),
    landF = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    water[i] = smooth[i] > sea ? 0 : 1
    landF[i] = 1 - water[i]
  }
  const cos = new Float32Array(height)
  for (let y = 0; y < height; y++) cos[y] = Math.max(0.08, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + (((x % width) + width) % width)

  // The current, on a half-resolution grid: along the coast, plus seeded eddies
  // (a divergence-free flow from a stream function) and a slight offshore drift.
  const gw = width >> 1,
    gh = height >> 1,
    gcount = gw * gh
  const gland = new Float32Array(gcount)
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      let land = 0
      for (let k = 0; k < 4; k++) land += landF[(y * 2 + (k >> 1)) * width + x * 2 + (k & 1)]
      gland[y * gw + x] = land / 4
    }
  const gat = (x: number, y: number) => Math.max(0, Math.min(gh - 1, y)) * gw + (((x % gw) + gw) % gw)
  const near = blur(gland, gw, gh, 2)
  const stream = new Float32Array(gcount)
  for (let y = 0; y < gh; y++) {
    const lat = ((y + 0.5) / gh - 0.5) * Math.PI
    for (let x = 0; x < gw; x++) {
      const lon = ((x + 0.5) / gw - 0.5) * Math.PI * 2
      stream[y * gw + x] = fbm([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)], 4, seed ^ 0x9105, 3)
    }
  }
  const ve = new Float32Array(gcount),
    vn = new Float32Array(gcount),
    oe = new Float32Array(gcount),
    on = new Float32Array(gcount)
  for (let y = 0; y < gh; y++) {
    const c2 = Math.max(0.08, Math.cos(((y + 0.5) / gh - 0.5) * Math.PI)),
      s2 = Math.sin(((y + 0.5) / gh - 0.5) * Math.PI)
    for (let x = 0; x < gw; x++) {
      const c = y * gw + x
      // Offshore: down the gradient of nearby land.
      let e = -(near[gat(x + 1, y)] - near[gat(x - 1, y)]) / (2 * c2),
        n = -(near[gat(x, y + 1)] - near[gat(x, y - 1)]) / 2
      const length = Math.hypot(e, n)
      if (length > 1e-6) {
        e /= length
        n /= length
      }
      oe[c] = e
      on[c] = n
      const coastal = smoothstep(0.0, 0.25, near[c])
      // The coast on the right in the north, on the left in the south; free near the equator.
      const along = 0.9 * Math.max(-1, Math.min(1, s2 * 3)) * coastal
      const se = ((stream[gat(x, y + 1)] - stream[gat(x, y - 1)]) * 0.5 * 30) / 2,
        sn = (-(stream[gat(x + 1, y)] - stream[gat(x - 1, y)]) * 0.5 * 30) / c2 / 2
      const eddy = 1 - 0.5 * coastal
      ve[c] = n * along + e * 0.15 * coastal + se * eddy
      vn[c] = -e * along + n * 0.15 * coastal + sn * eddy
    }
  }

  // Plumes: parcels traced from every mouth through that current, at field resolution.
  const C = new Float32Array(count),
    A = new Float32Array(count),
    FE = new Float32Array(count),
    FN = new Float32Array(count)
  const splat = (fx: number, fy: number, w: number, travel: number, e: number, n: number) => {
    const x0 = Math.floor(fx),
      y0 = Math.floor(fy),
      tx = fx - x0,
      ty = fy - y0
    for (let k = 0; k < 4; k++) {
      const i = at(x0 + (k & 1), y0 + (k >> 1))
      const v = w * (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty)
      C[i] += v
      A[i] += v * travel
      FE[i] += v * e
      FN[i] += v * n
    }
  }
  const wet = (fx: number, fy: number) => fy >= 0 && fy < height && water[at(Math.round(fx), Math.round(fy))] === 1
  let state = (seed ^ 0x6c0e1) >>> 0
  const rand = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const mouths: number[] = []
  for (let i = 0; i < count; i++) if (outflow[i] >= 4) mouths.push(i)
  mouths.sort((a, b) => outflow[b] - outflow[a])
  const MIN = Math.log(4),
    FULL = Math.log(3000)
  for (const i of mouths.slice(0, 900)) {
    const size = smoothstep(MIN, FULL, Math.log(outflow[i]))
    const parcels = Math.round(3 + 30 * size),
      steps = Math.round(18 + 70 * size),
      fade = Math.exp(-2.2 / steps)
    const weight = Math.pow(outflow[i], 0.8) / parcels
    const mx = i % width,
      my = (i - mx) / width
    const g = gat(mx >> 1, my >> 1)
    for (let p = 0; p < parcels; p++) {
      let x = mx + rand() - 0.5,
        y = my + rand() - 0.5
      // A jet out to sea that the current takes over, each parcel bending a little its own way.
      const jet = 0.8 + 1.4 * size
      let e = oe[g] * jet + (rand() - 0.5) * 0.6,
        n = on[g] * jet + (rand() - 0.5) * 0.6
      const fan = (rand() - 0.5) * (0.5 + 0.6 * size)
      let w = weight,
        travel = 0
      for (let step = 0; step < steps; step++) {
        const c = gat(Math.floor(x / 2), Math.floor(y / 2))
        e += (ve[c] - e) * 0.08
        n += (vn[c] - n) * 0.08
        let de = e - n * fan,
          dn = n + e * fan
        let nx = x + de / cos[Math.max(0, Math.min(height - 1, Math.round(y)))],
          ny = y + dn
        if (!wet(nx, ny)) {
          // Turned by the shore: keep only the part of the motion along it.
          const dot = de * oe[c] + dn * on[c]
          de -= dot * oe[c] * 1.2
          dn -= dot * on[c] * 1.2
          e = de
          n = dn
          nx = x + de / cos[Math.max(0, Math.min(height - 1, Math.round(y)))]
          ny = y + dn
          if (!wet(nx, ny)) break
        }
        x = nx
        y = ny
        travel += Math.hypot(de, dn)
        splat(x, y, w, travel, de, dn)
        w *= fade
      }
    }
  }
  // The trickle off short slopes and creeks spreads only a little.
  const trickle = new Float32Array(count)
  for (let i = 0; i < count; i++) if (outflow[i] > 0) trickle[i] = Math.pow(outflow[i], 0.8) * 0.6
  const soft = blur(C, width, height, 1),
    softTrickle = blur(trickle, width, height, 2),
    softA = blur(A, width, height, 1),
    softE = blur(FE, width, height, 1),
    softN = blur(FN, width, height, 1)

  // Nutrients relative to the world's own busy coasts, so a dry world still has bright mouths.
  const values: number[] = []
  for (let i = 0; i < count; i++) if (water[i] && soft[i] + softTrickle[i] > 0) values.push(soft[i] + softTrickle[i])
  values.sort((a, b) => a - b)
  const quantile = (q: number) => Math.max(1e-6, values.length ? values[Math.floor((values.length - 1) * q)] : 1)
  // Logarithmic: great rivers outshine creeks without leaving middling plumes black.
  const floor = quantile(0.6),
    span = Math.log(1 + quantile(0.995) / floor)

  // 3. Habitat at field resolution.
  const enclosed = blur(landF, width, height, 6)
  const shallow = new Float32Array(count)
  for (let i = 0; i < count; i++) shallow[i] = water[i] && sea - smooth[i] < 0.025 ? 1 : 0
  const shelf = blur(shallow, width, height, 4)
  const glow = new Float32Array(count),
    age = new Float32Array(count),
    fe = new Float32Array(count),
    fn = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const plume = soft[i],
      c = gat((i % width) >> 1, Math.floor(i / width) >> 1)
    age[i] = plume > 1e-6 ? softA[i] / plume : 0
    // Away from plumes the current itself steers the streaks.
    const mixed = smoothstep(0, floor * 0.5, plume)
    fe[i] = (plume > 1e-6 ? softE[i] / plume : 0) * mixed + ve[c] * (1 - mixed)
    fn[i] = (plume > 1e-6 ? softN[i] / plume : 0) * mixed + vn[c] * (1 - mixed)
    if (!water[i]) continue
    const nutrients = Math.min(1, Math.log(1 + (plume + softTrickle[i]) / floor) / span) ** 1.5
    const below = sea - smooth[i]
    const sheltered = smoothstep(0.22, 0.6, enclosed[i]),
      wide = smoothstep(0.35, 0.85, shelf[i])
    const habitat = (0.35 + 0.65 * Math.max(sheltered, wide)) * (1 - 0.5 * smoothstep(0.015, 0.12, below))
    glow[i] = nutrients * habitat
  }
  // Land beside the sea takes its water neighbours' glow, two texels deep.
  for (let pass = 0; pass < 2; pass++) {
    const from = glow.slice(),
      seen = water.slice()
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (water[i]) continue
        let sum = 0,
          n = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy
            if (ny < 0 || ny >= height) continue
            const j = ny * width + ((((x + dx) % width) + width) % width)
            if (seen[j]) {
              sum += from[j]
              n++
            }
          }
        if (n) {
          glow[i] = sum / n
          water[i] = 1
        }
      }
  }

  const map = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const o = i * 4
    map[o] = Math.round(Math.sqrt(Math.min(1, glow[i])) * 255)
    map[o + 1] = Math.round(Math.min(1, age[i] / GLOW_AGE_RANGE) * 255)
    map[o + 2] = Math.round(Math.max(0, Math.min(255, 127.5 + (fe[i] / GLOW_FLOW_RANGE) * 127.5)))
    map[o + 3] = Math.round(Math.max(0, Math.min(255, 127.5 + (fn[i] / GLOW_FLOW_RANGE) * 127.5)))
  }
  return map
}
