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
 * 2. Transport, on a half-resolution grid: nutrients are pushed offshore at the
 *    mouths, turned along the coast by a coastal current that keeps the coast on
 *    its right in the north and its left in the south (as river plumes do), bent
 *    by seeded eddies and spread a little, decaying as they go. Semi-Lagrangian
 *    steps that only read water, so land reflects rather than absorbs. Each
 *    parcel also carries its travel distance (age), which the shader uses to
 *    send tidal pulses down the plumes.
 * 3. Habitat, at field resolution: sheltered bays and lagoons (land on most
 *    sides) and wide shallow shelves hold the glow; deep water and exposed,
 *    steep coasts let it go.
 * 4. Bake (RGBA8, filtered): R = sqrt(mean glow), G = age, B/A = the current
 *    (east, north) in half-cells per step. Land near the coast takes its water
 *    neighbours' values so the glow is not dimmed where filtering crosses a shore.
 */

/** Travel distance (field texels) at full scale in the G channel. */
export const GLOW_AGE_RANGE = 96
/** Current speed (half-resolution cells per step) at full scale in B and A. */
export const GLOW_FLOW_RANGE = 3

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

  // 2. Transport on the half-resolution grid. A half cell is water if any of its texels is, so
  // narrow straits and small seas keep their water.
  const gw = width >> 1,
    gh = height >> 1,
    gcount = gw * gh
  const gwater = new Uint8Array(gcount),
    gland = new Float32Array(gcount),
    source = new Float32Array(gcount),
    cos = new Float32Array(gh),
    sin = new Float32Array(gh)
  for (let y = 0; y < gh; y++) {
    const lat = ((y + 0.5) / gh - 0.5) * Math.PI
    cos[y] = Math.max(0.08, Math.cos(lat))
    sin[y] = Math.sin(lat)
  }
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const c = y * gw + x
      let wet = 0,
        runoff = 0
      for (let k = 0; k < 4; k++) {
        const i = (y * 2 + (k >> 1)) * width + x * 2 + (k & 1)
        wet += water[i]
        runoff += outflow[i]
      }
      gwater[c] = wet > 0 ? 1 : 0
      gland[c] = 1 - wet / 4
      // Rivers feed plumes; the trickle off short coastal slopes barely shows.
      source[c] = Math.pow(runoff, 0.8) * (0.03 + 0.97 * smoothstep(3, 30, runoff))
    }
  const gat = (x: number, y: number) => Math.max(0, Math.min(gh - 1, y)) * gw + (((x % gw) + gw) % gw)
  const near = blur(gland, gw, gh, 2),
    reach = blur(gland, gw, gh, 10),
    push = blur(source, gw, gh, 4)
  // A typical mouth, so pushes saturate at big rivers whatever the world's rain.
  const mouths: number[] = []
  for (let c = 0; c < gcount; c++) if (source[c] > 0) mouths.push(source[c])
  mouths.sort((a, b) => a - b)
  const typical = mouths.length ? mouths[Math.floor(mouths.length * 0.9)] * 0.5 : 1
  // Seeded eddies: a divergence-free flow from a stream function.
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
    active: number[] = []
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const c = y * gw + x
      if (!gwater[c] || reach[c] < 0.002) continue
      active.push(c)
      // Offshore: down the gradient of nearby land.
      let oe = -(near[gat(x + 1, y)] - near[gat(x - 1, y)]) / (2 * cos[y]),
        on = -(near[gat(x, y + 1)] - near[gat(x, y - 1)]) / 2
      const length = Math.hypot(oe, on)
      const coastal = smoothstep(0.0, 0.2, near[c])
      if (length > 1e-6) {
        oe /= length
        on /= length
      }
      // The coast on the right in the north, on the left in the south; free near the equator.
      const turn = Math.max(-1, Math.min(1, sin[y] * 3))
      const along = 1.3 * turn * coastal
      const out = 1.8 * (push[c] / (push[c] + typical))
      const se = (stream[gat(x, y + 1)] - stream[gat(x, y - 1)]) * 0.5 * 24,
        sn = -(stream[gat(x + 1, y)] - stream[gat(x - 1, y)]) * 0.5 * 24 / cos[y]
      const eddy = 1 - 0.6 * coastal
      ve[c] = on * along + oe * out + se * eddy
      vn[c] = -oe * along + on * out + sn * eddy
    }
  const C = new Float32Array(gcount),
    A = new Float32Array(gcount),
    nextC = new Float32Array(gcount),
    nextA = new Float32Array(gcount)
  const DECAY = 0.955,
    SPREAD = 0.2,
    STEPS = 64
  /** Bilinear read of water cells only, at half-grid coordinates; land corners carry no weight. */
  const read = (fx: number, fy: number, field: Float32Array, other: Float32Array, out: number[]) => {
    fy = Math.max(0, Math.min(gh - 1, fy))
    const x0 = Math.floor(fx),
      y0 = Math.floor(fy),
      tx = fx - x0,
      ty = fy - y0
    let sum = 0,
      sumOther = 0,
      weight = 0
    for (let k = 0; k < 4; k++) {
      const c = gat(x0 + (k & 1), y0 + (k >> 1))
      if (!gwater[c]) continue
      const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty) + 1e-4
      sum += field[c] * w
      sumOther += other[c] * w
      weight += w
    }
    out[0] = weight > 0 ? sum / weight : 0
    out[1] = weight > 0 ? sumOther / weight : 0
  }
  const sample = [0, 0]
  for (let step = 0; step < STEPS; step++) {
    for (const c of active) {
      const x = c % gw,
        y = (c - x) / gw
      read(x - ve[c] / cos[y], y - vn[c], C, A, sample)
      const travel = Math.max(0.35, Math.hypot(ve[c], vn[c]))
      nextC[c] = source[c] + DECAY * sample[0]
      nextA[c] = DECAY * (sample[1] + sample[0] * travel)
    }
    // A little spreading so plumes fan out; the result is the next step's input.
    for (const c of active) {
      const x = c % gw,
        y = (c - x) / gw
      let sumC = 0,
        sumA = 0,
        n = 0
      for (let k = 0; k < 4; k++) {
        const j = k === 0 ? gat(x + 1, y) : k === 1 ? gat(x - 1, y) : k === 2 ? gat(x, y + 1) : gat(x, y - 1)
        if (!gwater[j]) continue
        sumC += nextC[j]
        sumA += nextA[j]
        n++
      }
      C[c] = n ? nextC[c] * (1 - SPREAD) + (sumC / n) * SPREAD : nextC[c]
      A[c] = n ? nextA[c] * (1 - SPREAD) + (sumA / n) * SPREAD : nextA[c]
    }
  }

  // Nutrients relative to the world's own busy coasts, so a dry world still has bright mouths.
  const coastal: number[] = []
  for (const c of active) if (near[c] > 0.15 && C[c] > 0) coastal.push(C[c])
  coastal.sort((a, b) => a - b)
  const quantile = (q: number) => Math.max(1e-6, coastal.length ? coastal[Math.floor((coastal.length - 1) * q)] : 1)
  // Logarithmic: great rivers outshine creeks without leaving middling coasts black.
  const floor = quantile(0.75),
    span = Math.log(1 + quantile(0.995) / floor)
  if (typeof process !== 'undefined' && process.env?.GLOW_DEBUG)
    ;(globalThis as Record<string, unknown>).glowDebug = { C, gw, gh, gwater },
    console.log('speed', [0.1, 0.5, 0.9, 0.99].map(q => active.map(c => Math.hypot(ve[c], vn[c])).sort((a, b) => a - b)[Math.floor(active.length * q)].toFixed(3)).join(' ')),
    console.log('coastal C', [0.5, 0.75, 0.9, 0.97, 0.995].map(q => coastal[Math.floor(coastal.length * q)]?.toFixed(3)).join(' '), 'mouth typical', typical.toFixed(3))

  // 3. Habitat at field resolution.
  const enclosed = blur(landF, width, height, 6)
  const shallow = new Float32Array(count)
  for (let i = 0; i < count; i++) shallow[i] = water[i] && sea - smooth[i] < 0.025 ? 1 : 0
  const shelf = blur(shallow, width, height, 4)
  const glow = new Float32Array(count),
    age = new Float32Array(count),
    fe = new Float32Array(count),
    fn = new Float32Array(count)
  for (let y = 0; y < height; y++) {
    const gy = (y + 0.5) / 2 - 0.5,
      y0 = Math.floor(gy),
      ty = gy - y0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const gx = (x + 0.5) / 2 - 0.5,
        x0 = Math.floor(gx),
        tx = gx - x0
      let c = 0,
        a = 0,
        e = 0,
        n = 0
      for (let k = 0; k < 4; k++) {
        const g = gat(x0 + (k & 1), y0 + (k >> 1))
        const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty)
        c += C[g] * w
        a += A[g] * w
        e += ve[g] * w
        n += vn[g] * w
      }
      fe[i] = e
      fn[i] = n
      age[i] = c > 1e-6 ? (a / c) * 2 : 0
      if (!water[i]) continue
      const nutrients = Math.min(1, Math.log(1 + c / floor) / span) ** 1.8
      const below = sea - smooth[i]
      const sheltered = smoothstep(0.22, 0.6, enclosed[i]),
        wide = smoothstep(0.35, 0.85, shelf[i])
      const habitat = (0.3 + 0.7 * Math.max(sheltered, wide)) * (1 - 0.55 * smoothstep(0.015, 0.12, below))
      glow[i] = nutrients * habitat
    }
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
            const j = ny * width + (((x + dx) % width) + width) % width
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
