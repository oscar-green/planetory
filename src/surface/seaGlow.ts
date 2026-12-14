import { fbmRow, longitudeTable } from '../generator/noise.js'
import { blur } from './grid.js'

/*
 * The sea-glow tile for bioluminescent seas, derived once from a solid world's
 * canonical height and drainage in the surface worker. Presentation only:
 * nothing here changes height, land/water or placement.
 *
 * The glow is an ecosystem fed by the land:
 * 1. Sources: the rain-weighted runoff every coastal water cell receives from
 *    the land draining into it (landMaps.ts). River mouths are strong sources,
 *    dry and short catchments weak ones.
 * 2. Plumes: parcels leave each mouth as a jet, fan out, and are turned by a
 *    coastal current that keeps the coast on its right in the north and its
 *    left in the south (as river plumes do) and bent by seeded eddies, fading
 *    as they go. Bigger rivers send more parcels further. Each parcel deposits
 *    its glow and its travel distance (age, which the shader uses to send
 *    tidal pulses down the plumes). The trickle off short coastal slopes
 *    spreads along the shore, so fed coasts read as one lit band.
 * 3. Habitat, at field resolution: sheltered bays and lagoons (land on most
 *    sides) and wide shallow shelves hold the glow; deep water and exposed,
 *    steep coasts let it go. Small enclosed seas are capped, so a river ending
 *    in one does not flood it white.
 * 4. Bake at light-map tile size (RGBA8, filtered; the fourth tile of the land
 *    light map): R = sqrt(mean glow over the water in each texel), G = sqrt of
 *    a wide haze of it (cloud underlight, and where the shader may skip), B =
 *    travel, A = shelf breadth (the share of nearby water that is shallow), which
 *    the day ocean uses to widen bright banks on broad shelves and keep steep
 *    coasts dark. Land near the coast takes its water neighbours' values so
 *    filtering does not dim them where they cross a shore.
 */

/** Travel distance (field texels) at full scale in the B channel. */
export const GLOW_AGE_RANGE = 96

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
  /** Size of the baked tile; the field must be a whole multiple of it. */
  tileWidth: number
  tileHeight: number
}

export function buildSeaGlow({ smooth, outflow, width, height, sea, seed, tileWidth, tileHeight }: SeaGlowInput) {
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
  const { cos: cosLon, sin: sinLon } = longitudeTable(gw)
  const X = new Float64Array(gw),
    Y = new Float64Array(gw),
    Z = new Float64Array(gw),
    noise = new Float64Array(gw)
  for (let y = 0; y < gh; y++) {
    const lat = ((y + 0.5) / gh - 0.5) * Math.PI,
      c = Math.cos(lat)
    Y.fill(Math.sin(lat))
    for (let x = 0; x < gw; x++) {
      X[x] = c * cosLon[x]
      Z[x] = c * sinLon[x]
    }
    fbmRow(noise, X, Y, Z, gw, 4, seed ^ 0x9105, 3)
    stream.set(noise, y * gw)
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
    A = new Float32Array(count)
  const splat = (fx: number, fy: number, w: number, travel: number) => {
    const x0 = Math.floor(fx),
      y0 = Math.floor(fy),
      tx = fx - x0,
      ty = fy - y0
    for (let k = 0; k < 4; k++) {
      const i = at(x0 + (k & 1), y0 + (k >> 1))
      const v = w * (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty)
      C[i] += v
      A[i] += v * travel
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
        splat(x, y, w, travel)
        w *= fade
      }
    }
  }
  // The trickle off short slopes and creeks spreads along the shore, so a fed coast reads as one band.
  const trickle = new Float32Array(count)
  for (let i = 0; i < count; i++) if (outflow[i] > 0) trickle[i] = Math.pow(outflow[i], 0.8) * 0.6
  const soft = blur(C, width, height, 1),
    softTrickle = blur(trickle, width, height, 3),
    softA = blur(A, width, height, 1)

  // Nutrients relative to the world's own busy coasts, so a dry world still has bright mouths.
  const values: number[] = []
  for (let i = 0; i < count; i++) if (water[i] && soft[i] + softTrickle[i] > 0) values.push(soft[i] + softTrickle[i])
  const quantile = (q: number) => Math.max(1e-6, values.length ? select(values, Math.floor((values.length - 1) * q)) : 1)
  // Logarithmic: great rivers outshine creeks without leaving middling plumes black.
  const floor = quantile(0.6),
    span = Math.log(1 + quantile(0.995) / floor)

  // 3. Habitat at field resolution.
  const enclosed = blur(landF, width, height, 6)
  const shallow = new Float32Array(count)
  for (let i = 0; i < count; i++) shallow[i] = water[i] && sea - smooth[i] < 0.025 ? 1 : 0
  const shelf = blur(shallow, width, height, 4)
  const area = waterBodyArea(water, cos, width, height)
  const glow = new Float32Array(count),
    age = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    if (!water[i]) continue
    const plume = soft[i]
    age[i] = plume > 1e-6 ? softA[i] / plume : 0
    const nutrients = Math.min(1, Math.log(1 + (plume + softTrickle[i]) / floor) / span) ** 1.5
    const below = sea - smooth[i]
    const sheltered = smoothstep(0.22, 0.6, enclosed[i]),
      wide = smoothstep(0.35, 0.85, shelf[i])
    const habitat = (0.35 + 0.65 * Math.max(sheltered, wide)) * (1 - 0.5 * smoothstep(0.015, 0.12, below))
    // Small enclosed seas fill with whatever runs into them: cap them below the open coasts' best.
    const cap = 0.12 + 0.73 * smoothstep(500, 20000, area[i])
    glow[i] = Math.min(cap, nutrients * habitat)
  }

  // 4. The tile: the mean over each texel's water, then land beside the sea takes its neighbours' glow.
  const sx = width / tileWidth,
    sy = height / tileHeight,
    tiles = tileWidth * tileHeight
  const tileGlow = new Float32Array(tiles),
    tileAge = new Float32Array(tiles),
    tileShelf = new Float32Array(tiles),
    filled = new Uint8Array(tiles)
  for (let y = 0; y < tileHeight; y++)
    for (let x = 0; x < tileWidth; x++) {
      let sum = 0,
        travel = 0,
        breadth = 0,
        cells = 0
      for (let dy = 0; dy < sy; dy++)
        for (let dx = 0; dx < sx; dx++) {
          const i = (y * sy + dy) * width + x * sx + dx
          if (!water[i]) continue
          sum += glow[i]
          travel += glow[i] * age[i]
          breadth += shelf[i]
          cells++
        }
      const t = y * tileWidth + x
      if (!cells) continue
      filled[t] = 1
      tileGlow[t] = sum / cells
      tileAge[t] = sum > 1e-6 ? travel / sum : 0
      tileShelf[t] = breadth / cells
    }
  // Pass numbers distinguish old neighbours from those just filled.
  for (let pass = 1; pass <= 2; pass++) {
    for (let y = 0; y < tileHeight; y++)
      for (let x = 0; x < tileWidth; x++) {
        const t = y * tileWidth + x
        if (filled[t]) continue
        let sum = 0,
          breadth = 0,
          n = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const ny = y + dy
            if (ny < 0 || ny >= tileHeight) continue
            const j = ny * tileWidth + ((((x + dx) % tileWidth) + tileWidth) % tileWidth)
            if (filled[j] && filled[j] <= pass) {
              sum += tileGlow[j]
              breadth += tileShelf[j]
              n++
            }
          }
        if (n) {
          tileGlow[t] = sum / n
          tileShelf[t] = breadth / n
          filled[t] = pass + 1
        }
      }
  }
  const haze = blur(tileGlow, tileWidth, tileHeight, 6)
  const map = new Uint8Array(tiles * 4)
  for (let t = 0; t < tiles; t++) {
    const o = t * 4
    map[o] = Math.round(Math.sqrt(Math.min(1, tileGlow[t])) * 255)
    map[o + 1] = Math.round(Math.sqrt(Math.min(1, haze[t])) * 255)
    map[o + 2] = Math.round(Math.min(1, tileAge[t] / GLOW_AGE_RANGE) * 255)
    map[o + 3] = Math.round(Math.min(1, tileShelf[t]) * 255)
  }
  return map
}

/** Quickselect the exact order statistic without sorting the rest of the coast.
 * Bound the partition work for pathological input by sorting the remaining span. */
function select(values: number[], rank: number) {
  let lo = 0,
    hi = values.length - 1,
    budget = values.length * 5
  while (lo < hi) {
    budget -= hi - lo + 1
    if (budget < 0) return values.slice(lo, hi + 1).sort((a, b) => a - b)[rank - lo]
    const pivot = values[(lo + hi) >> 1]
    let i = lo,
      j = hi
    while (i <= j) {
      while (values[i] < pivot) i++
      while (values[j] > pivot) j--
      if (i <= j) {
        const tmp = values[i]
        values[i++] = values[j]
        values[j--] = tmp
      }
    }
    if (rank <= j) hi = j
    else if (rank >= i) lo = i
    else break
  }
  return values[rank]
}

/** Flood each connected sea once. The queue retains its members so we can
 * write the final area directly, using -1 for cells already queued. */
function waterBodyArea(water: Uint8Array, cos: Float32Array, width: number, height: number) {
  const count = width * height,
    queue = new Int32Array(count),
    area = new Float32Array(count)
  let tail = 0
  function visit(i: number) {
    if (water[i] && !area[i]) {
      area[i] = -1
      queue[tail++] = i
    }
  }
  for (let start = 0; start < count; start++) {
    if (!water[start] || area[start]) continue
    tail = 0
    visit(start)
    let size = 0
    for (let k = 0; k < tail; k++) {
      const i = queue[k],
        x = i % width
      size += cos[(i - x) / width]
      visit(x === 0 ? i + width - 1 : i - 1)
      visit(x === width - 1 ? i - width + 1 : i + 1)
      if (i >= width) visit(i - width)
      if (i + width < count) visit(i + width)
    }
    for (let k = 0; k < tail; k++) area[queue[k]] = size
  }
  return area
}
