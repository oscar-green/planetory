import { fbm } from '../generator/noise.js'
import { blur, MinHeap } from './grid.js'

/*
 * A baked settlement map for night lights, derived once from a solid world's
 * canonical field and drainage in the surface worker. Presentation only:
 * nothing here changes height, land/water, biomes or placement.
 *
 * 1. Habitability on the field grid: flat, temperate, watered lowland near
 *    coasts and rivers. Regional development leaves whole areas empty, though
 *    small landmasses are rarely left dark.
 * 2. Cities by weighted sampling, ranked by a lognormal potential and sized by
 *    rank (Zipf), with spacing that grows with size.
 * 3. Trunk roads: least-cost paths on a half-resolution grid between
 *    neighbouring cities (a relative neighbourhood graph), heaviest gravity
 *    first. Built roads are cheap to reuse, so trunks are shared. Short sea
 *    crossings (ferries) link islands; the shader draws no light on water.
 * 4. Towns of varied size along trunks and coasts and in good country, local
 *    roads from the larger of them, villages along local roads with gaps, and
 *    clustered villages off the roads. Cities sprawl along their roads.
 * 5. Bake at field resolution (RGBA8): light density (R) and, near roads, the
 *    nearest road as a local line (G offset, B angle) with its traffic (A).
 */

/** Road line range, in field texels (latitude rows). */
export const ROAD_RANGE = 1.6
/** Light density at full scale in the R channel, which is stored as sqrt(light / LIGHT_SCALE). */
export const LIGHT_SCALE = 3

export type SettlementInput = {
  field: Uint8Array
  biomes: Uint8Array
  /** The field's biome weights, eight bytes per texel (`Field.biomeWeights`). */
  weights: Uint8Array
  /** The drainage's rivers map and reconstructed height (landMaps.ts). */
  rivers: Uint8Array
  smooth: Float32Array
  width: number
  height: number
  sea: number
  seed: number
}

type Vec = [number, number, number]
/** kind: 0 city, 1 town, 2 village. */
type Place = { x: number; y: number; v: Vec; size: number; kind: 0 | 1 | 2 }
type Road = [number, number][]

function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** A shifted Zipf distribution gives several large cities before the long tail of towns. */
const citySize = (rank: number) => 1 / Math.pow(1 + rank * 0.32, 1.22)
const DX = [1, 1, 0, -1, -1, -1, 0, 1]
const DY = [0, 1, 1, 1, 0, -1, -1, -1]
/** Cost per half-resolution cell on roads already built, relative to new ground. */
const ROAD_DISCOUNT = 0.3
/** Ferries cross at most this many half-resolution cells from land. */
const FERRY_REACH = 6

export function buildSettlements({ field, biomes, weights, rivers, smooth, width, height, sea, seed }: SettlementInput) {
  const count = width * height
  const rand = random(seed ^ 0x5e771e)
  const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(Math.PI * 2 * rand())
  const wrapX = (x: number) => ((x % width) + width) % width
  const cosLat = new Float32Array(height)
  for (let y = 0; y < height; y++) cosLat[y] = Math.max(0.02, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))
  const direction = (x: number, y: number): Vec => {
    const lat = ((y + 0.5) / height - 0.5) * Math.PI,
      lon = ((x + 0.5) / width - 0.5) * Math.PI * 2
    return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
  }
  /** Great-circle distance in latitude texels. */
  const texelsPerRadian = height / Math.PI
  const distance = (a: Vec, b: Vec) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * texelsPerRadian

  const land = new Uint8Array(count)
  for (let i = 0; i < count; i++) land[i] = smooth[i] > sea + 0.002 ? 1 : 0

  // 1. Habitability and everything that places settlements work on a half-resolution grid (cells of
  // 2x2 texels), the grid roads are routed on; only the bake runs at field resolution.
  const gw = width >> 1,
    gh = height >> 1,
    gcount = gw * gh
  const gcos = new Float32Array(gh),
    gdiagonal = new Float32Array(gh)
  for (let y = 0; y < gh; y++) {
    gcos[y] = Math.max(0.05, Math.cos(((y + 0.5) / gh - 0.5) * Math.PI))
    gdiagonal[y] = Math.sqrt(gcos[y] * gcos[y] + 1)
  }
  const cell = (x: number, y: number) => Math.min(gh - 1, y >> 1) * gw + Math.min(gw - 1, x >> 1)
  // Cell means of height, moisture, ice and the barren biomes' weights (snow, tundra, rock, desert);
  // the largest river; land if half its texels are.
  const ground = new Float32Array(gcount),
    wet = new Float32Array(gcount),
    frozen = new Float32Array(gcount),
    barren = new Float32Array(gcount * 4),
    river = new Float32Array(gcount),
    landCell = new Uint8Array(gcount)
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      const c = y * gw + x
      let landCount = 0
      for (let k = 0; k < 4; k++) {
        const i = (y * 2 + (k >> 1)) * width + x * 2 + (k & 1),
          o = i * 4
        landCount += land[i]
        ground[c] += smooth[i] * 0.25
        wet[c] += field[o + 1] / 1020
        frozen[c] += biomes[o + 3] / 1020
        for (let b = 0; b < 4; b++) barren[c * 4 + b] += weights[i * 8 + b] / 1020
        if (rivers[o] & 16) river[c] = Math.max(river[c], rivers[o + 1] / 255)
      }
      landCell[c] = landCount >= 2 ? 1 : 0
    }

  // Distance to the sea in texels (two-pass chamfer over cells, horizontal steps scaled by latitude).
  const coastDistance = new Float32Array(gcount)
  for (let i = 0; i < gcount; i++) coastDistance[i] = landCell[i] ? 1e6 : 0
  for (let pass = 0; pass < 2; pass++) {
    const s = pass === 0 ? -1 : 1
    for (let k = 0; k < gh; k++) {
      const y = pass === 0 ? k : gh - 1 - k,
        row = y * gw,
        c = gcos[y] * 2,
        diagonal = Math.sqrt(c * c + 4)
      const other = y + s >= 0 && y + s < gh ? (y + s) * gw : -1
      for (let k2 = 0; k2 < gw; k2++) {
        const x = pass === 0 ? k2 : gw - 1 - k2,
          i = row + x
        if (!landCell[i]) continue
        const xs = x + s < 0 ? gw - 1 : x + s >= gw ? 0 : x + s
        let best = Math.min(coastDistance[i], coastDistance[row + xs] + c)
        if (other >= 0) {
          const left = x === 0 ? gw - 1 : x - 1,
            right = x === gw - 1 ? 0 : x + 1
          best = Math.min(
            best,
            coastDistance[other + x] + 2,
            coastDistance[other + left] + diagonal,
            coastDistance[other + right] + diagonal,
          )
        }
        coastDistance[i] = best
      }
    }
  }

  // Landmass areas (texels at equatorial scale): small islands are rarely left dark.
  const landmass = new Int32Array(gcount).fill(-1),
    areas: number[] = [],
    stack = new Int32Array(gcount)
  for (let s = 0; s < gcount; s++) {
    if (!landCell[s] || landmass[s] >= 0) continue
    const id = areas.length
    let top = 0,
      area = 0
    stack[top++] = s
    landmass[s] = id
    while (top) {
      const i = stack[--top],
        x = i % gw,
        y = (i - x) / gw
      area += gcos[y] * 4
      const neighbours = [y > 0 ? i - gw : -1, y < gh - 1 ? i + gw : -1, x > 0 ? i - 1 : i + gw - 1, x < gw - 1 ? i + 1 : i - gw + 1]
      for (const j of neighbours)
        if (j >= 0 && landCell[j] && landmass[j] < 0) {
          landmass[j] = id
          stack[top++] = j
        }
    }
    areas.push(area)
  }

  // Habitability: 0 on water, ice, snow, desert and mountains.
  const habitable = new Float32Array(gcount),
    slope = new Float32Array(gcount)
  for (let y = 1; y < gh - 1; y++) {
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      const i = row + x
      if (!landCell[i]) continue
      // Height change per texel.
      const east = ground[row + (x === gw - 1 ? 0 : x + 1)] - ground[row + (x === 0 ? gw - 1 : x - 1)],
        north = ground[i + gw] - ground[i - gw]
      slope[i] = Math.sqrt((east * east) / (gcos[y] * gcos[y]) + north * north) * 0.25
      if (gcos[y] < 0.2) continue
      let climate = (1 - frozen[i]) * smoothstep(0.1, 0.38, wet[i]) * (1 - 0.35 * smoothstep(0.82, 1, wet[i]))
      if (climate <= 0) continue
      // Barren biomes keep settlements away. From the biome weights, never the colours, so a
      // recolour cannot move a city; tuned to place cities about where the colour test it replaced did.
      const bare = (b: number) => smoothstep(0.6, 1, barren[i * 4 + b])
      climate *= 1 - Math.min(1, bare(0) + 0.8 * bare(1) + 0.7 * bare(2) + 0.9 * bare(3))
      const altitude = (ground[i] - sea) / (1 - sea)
      const lowland = Math.exp(-altitude / 0.16) * (1 - smoothstep(0.004, 0.02, slope[i]) * 0.85)
      // Cell centres sit about a texel inland of the coast.
      const coast = 1 + 1.3 * Math.exp(-(coastDistance[i] - 1) / 1.6)
      habitable[i] = climate * lowland * coast * (1 + 1.5 * river[i])
    }
  }
  // River mouths of large rivers draw cities.
  for (let i = 0; i < gcount; i++) {
    if (landCell[i] || river[i] <= 0.3) continue
    const x = i % gw,
      y = (i - x) / gw
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy
      if (ny < 0 || ny >= gh) continue
      for (let dx = -1; dx <= 1; dx++) {
        const j = ny * gw + ((x + dx + gw) % gw)
        if (landCell[j]) habitable[j] *= 1 + 2.5 * river[i]
      }
    }
  }
  // Regional development, smooth at this scale, so a coarse grid sampled bilinearly is enough.
  const cw = gw >> 2,
    ch = gh >> 2,
    development = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++)
      development[y * cw + x] = smoothstep(0.32, 0.68, fbm(direction(x * 8 + 3.5, y * 8 + 3.5), 2.2, seed ^ 0xc171e5, 3))
  const floors = areas.map(area => 0.035 + 0.605 * (1 - smoothstep(4000, 40000, area)))
  for (let y = 0; y < gh; y++) {
    const fy = Math.max(0, Math.min(ch - 1.001, (y + 0.5) / 4 - 0.5)),
      y0 = Math.floor(fy),
      ty = fy - y0
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x
      if (habitable[i] <= 0) continue
      const fx = (x + 0.5) / 4 - 0.5 + cw,
        x0 = Math.floor(fx),
        tx = fx - x0,
        xa = x0 % cw,
        xb = (x0 + 1) % cw
      const top = development[y0 * cw + xa] * (1 - tx) + development[y0 * cw + xb] * tx,
        bottom = development[(y0 + 1) * cw + xa] * (1 - tx) + development[(y0 + 1) * cw + xb] * tx
      const floor = floors[landmass[i]]
      habitable[i] *= floor + (1 - floor) * smoothstep(0.18, 0.82, top + (bottom - top) * ty)
    }
  }
  // Hinterland: habitability gathered over a few texels, so places sit in good regions.
  const hinterland = blur(habitable, gw, gh, 2)
  /** A random land texel of a habitable cell, even where it straddles the shore. */
  const texelOf = (c: number) => {
    const x = c % gw
    const tx = x * 2 + (rand() < 0.5 ? 0 : 1),
      ty = ((c - x) / gw) * 2 + (rand() < 0.5 ? 0 : 1)
    // At least two of the four texels are land, so one of these three must be dry.
    if (land[ty * width + tx]) return { x: tx, y: ty }
    if (land[ty * width + (tx ^ 1)]) return { x: tx ^ 1, y: ty }
    return { x: tx, y: ty ^ 1 }
  }

  // 2. Cities: weighted candidates, ranked by a lognormal potential, spaced by size.
  let total = 0
  for (let y = 0; y < gh; y++) for (let x = 0, row = y * gw; x < gw; x++) total += habitable[row + x] * gcos[y] * 4
  // Weighted sampling without replacement (Efraimidis and Spirakis): the largest keys win.
  const key = new Float32Array(gcount)
  for (let i = 0; i < gcount; i++) if (habitable[i] > 0.02) key[i] = Math.pow(rand(), 1 / habitable[i])
  const candidates = topKeys(key, 1500).map(c => ({
    ...texelOf(c),
    potential: (hinterland[c] + habitable[c] * 0.3) * Math.exp(normal() * 0.9),
  }))
  candidates.sort((a, b) => b.potential - a.potential)
  // Settled area scales the number of cities, so archipelagos stay sparse.
  const cityCount = Math.max(6, Math.min(200, Math.round(total / 155)))
  const radius = (size: number) => 0.7 + 5.5 * Math.sqrt(size)
  const index = new PlaceIndex(width, height, cosLat)
  const places: Place[] = []
  const add = (place: Place) => {
    places.push(place)
    index.add(place)
  }
  for (const { x, y } of candidates) {
    if (places.length >= cityCount) break
    // Zipf by rank, but a city's sprawl fits its landmass: no metro floods a small island.
    const fits = Math.max(0, Math.sqrt(areas[landmass[cell(x, y)]] / Math.PI) / 3 - 0.7) / 5.5
    const size = Math.max(citySize(cityCount - 1), Math.min(citySize(places.length), fits * fits)),
      v = direction(x, y)
    const reach = 2.5 + 2.2 * radius(size)
    if (!index.any(x, y, reach + 2.2 * radius(1), other => distance(v, other.v) < reach + 2.2 * radius(other.size)))
      add({ x, y, v, size, kind: 0 })
  }
  const cities = places.slice()
  const smallest = cities.length ? cities[cities.length - 1].size : 0.01

  // 3. Roads on the half-resolution grid.
  /** Steps from land: 0 on land, 1 to FERRY_REACH offshore, 255 on open ocean. */
  const offshore = new Uint8Array(gcount)
  const cost = new Float32Array(gcount)
  for (let i = 0; i < gcount; i++) {
    cost[i] = 1 + slope[i] * 300 + (Math.max(0, ground[i] - sea) / (1 - sea)) * 6 + frozen[i] * 15
    offshore[i] = landCell[i] ? 0 : 255
  }
  const queue = new Int32Array(gcount)
  let head = 0,
    tail = 0
  for (let i = 0; i < gcount; i++) if (!offshore[i]) queue[tail++] = i
  while (head < tail) {
    const i = queue[head++],
      ring = offshore[i] + 1
    if (ring > FERRY_REACH) continue
    const x = i % gw,
      y = (i - x) / gw
    for (let d = 0; d < 8; d++) {
      const ny = y + DY[d]
      if (ny < 0 || ny >= gh) continue
      const j = ny * gw + ((x + DX[d] + gw) % gw)
      if (offshore[j] === 255) {
        offshore[j] = ring
        queue[tail++] = j
      }
    }
  }
  // Ferries cross near land; open ocean is all but closed.
  for (let i = 0; i < gcount; i++) if (offshore[i]) cost[i] = offshore[i] === 255 ? 40 : 3.5 + offshore[i] * 0.4

  const onRoad = new Uint8Array(gcount),
    traffic = new Float32Array(gcount)
  const heap = new MinHeap(gcount)
  const score = new Float32Array(gcount),
    stamp = new Int32Array(gcount),
    from = new Int32Array(gcount)
  let search = 0
  const gridVectors = new Float32Array(gcount * 3)
  for (let i = 0; i < gcount; i++) {
    const x = i % gw
    gridVectors.set(direction(x * 2 + 0.5, ((i - x) / gw) * 2 + 0.5), i * 3)
  }
  const gridDirection = (i: number): Vec => [gridVectors[i * 3], gridVectors[i * 3 + 1], gridVectors[i * 3 + 2]]
  /** Roads leaving each city, as directions, for sprawl along them. */
  const roadsFrom = new Map<Place, [number, number][]>()
  /** Least-cost road between two places, in field texels; null if too costly. */
  const route = (a: Place, b: Place, gravity: number): Road | null => {
    const startIndex = cell(a.x, a.y),
      goalIndex = cell(b.x, b.y)
    if (startIndex === goalIndex) return null
    const gx = gridVectors[goalIndex * 3],
      gy = gridVectors[goalIndex * 3 + 1],
      gz = gridVectors[goalIndex * 3 + 2]
    /** Grid steps to the goal at the cost of open flat ground, from the chord (a slight underestimate). */
    const heuristic = (i: number) => {
      const dx = gridVectors[i * 3] - gx,
        dy = gridVectors[i * 3 + 1] - gy,
        dz = gridVectors[i * 3 + 2] - gz
      return Math.sqrt(dx * dx + dy * dy + dz * dz) * texelsPerRadian * 0.5
    }
    const straight = heuristic(startIndex)
    search++
    heap.size = 0
    stamp[startIndex] = search
    score[startIndex] = 0
    from[startIndex] = -1
    heap.push(heuristic(startIndex), startIndex)
    const limit = straight * 3 + 16
    // Searches that wander far from the straight line rarely end in a road worth drawing.
    const budget = 3000 + straight * straight * 6
    let found = false,
      expanded = 0
    while (heap.size && ++expanded < budget) {
      const i = heap.pop()
      if (i === goalIndex) {
        found = true
        break
      }
      const here = score[i]
      if (here > limit) break
      const x = i % gw,
        y = (i - x) / gw
      for (let d = 0; d < 8; d++) {
        const ny = y + DY[d]
        if (ny < 0 || ny >= gh) continue
        const j = ny * gw + ((x + DX[d] + gw) % gw)
        const run = d & 1 ? gdiagonal[y] : DX[d] ? gcos[y] : 1
        const next = here + run * (cost[j] + cost[i]) * 0.5 * (onRoad[j] && onRoad[i] ? ROAD_DISCOUNT : 1)
        if (stamp[j] === search && score[j] <= next) continue
        stamp[j] = search
        score[j] = next
        from[j] = i
        heap.push(next + heuristic(j), j)
      }
    }
    // Around a range or across open sea: leave the places unlinked. The heuristic overestimates
    // along built roads, so routes are close to cheapest rather than exact; they still share trunks.
    if (!found || score[goalIndex] > limit) return null
    const path: number[] = []
    for (let i = goalIndex; i >= 0; i = from[i]) path.push(i)
    path.reverse()
    // Points in field texels, unwrapped in x and gently displaced so they do not follow the grid.
    const points: Road = []
    for (const i of path) {
      const x = i % gw,
        v = gridDirection(i)
      let fx = x * 2 + 0.5 + (fbm(v, 60, seed ^ 0x3a1, 2) - 0.5) * 2.4
      const fy = ((i - x) / gw) * 2 + 0.5 + (fbm(v, 60, seed ^ 0x3a2, 2) - 0.5) * 2.4
      if (points.length) fx = unwrap(fx, points[points.length - 1][0], width)
      points.push([fx, fy])
      onRoad[i] = 1
      traffic[i] += gravity
    }
    points[0] = [a.x + 0.5, a.y + 0.5]
    points[points.length - 1] = [unwrap(b.x + 0.5, points[Math.max(0, points.length - 2)][0], width), b.y + 0.5]
    const road = chaikin(points)
    const n = road.length
    if (n >= 4)
      for (const [place, end, toward] of [
        [a, road[0], road[Math.min(n - 1, 12)]],
        [b, road[n - 1], road[Math.max(0, n - 13)]],
      ] as const)
        if (place.kind === 0) {
          const list = roadsFrom.get(place) ?? []
          list.push([toward[0] - end[0], toward[1] - end[1]])
          roadsFrom.set(place, list)
        }
    return road
  }
  /** Calls `visit` at intervals of `spacing()` texels along a road, on land. */
  const along = (road: Road, spacing: () => number, visit: (x: number, y: number, fx: number, fy: number) => void) => {
    let travelled = spacing() * rand(),
      next = spacing()
    for (let k = 1; k < road.length; k++) {
      const [ax, ay] = road[k - 1],
        [bx, by] = road[k]
      const dx = (bx - ax) * cosLat[Math.max(0, Math.min(height - 1, Math.floor(by)))]
      travelled += Math.sqrt(dx * dx + (by - ay) * (by - ay))
      if (travelled < next) continue
      travelled = 0
      next = spacing()
      const x = wrapX(Math.floor(bx)),
        y = Math.max(0, Math.min(height - 1, Math.floor(by)))
      if (land[y * width + x]) visit(x, y, bx, by)
    }
  }
  const near = (v: Vec, x: number, y: number, range: number) =>
    index.any(x, y, range + radius(1), other => distance(v, other.v) < range + radius(other.size) * 0.8)
  /** Clustering over a few dozen texels: villages gather in some places and leave gaps between. */
  const clustered = (v: Vec) => smoothstep(0.38, 0.62, fbm(v, 14, seed ^ 0x71a6e, 2))
  const gravity = (a: Place, b: Place, d: number) => (a.size * b.size) / (d * d + 25)

  // Trunk roads between neighbouring cities, heaviest first, so later routes share trunks.
  const roads: Road[] = []
  /** Places on different landmasses link only across a ferry's reach of sea. */
  const reachable = (a: Place, b: Place, d: number) => landmass[cell(a.x, a.y)] === landmass[cell(b.x, b.y)] || d < FERRY_REACH * 4 + 4
  for (const edge of neighbourEdges(cities, 56, distance)) {
    const a = cities[edge.a],
      b = cities[edge.b]
    if (!reachable(a, b, edge.d)) continue
    const road = route(a, b, gravity(a, b, edge.d))
    if (road) roads.push(road)
  }
  let maxTraffic = 1e-12
  for (let i = 0; i < gcount; i++) if (traffic[i] > maxTraffic) maxTraffic = traffic[i]
  /** Traffic on a log scale: trunks near 1, quiet lanes near 0. */
  const busyness = (x: number, y: number) => {
    const t = traffic[Math.max(0, Math.min(gh - 1, Math.floor(y / 2))) * gw + ((Math.floor(wrapX(x) / 2) + gw) % gw)]
    return t > 0 ? Math.max(0, 1 + Math.log10(t / maxTraffic) / 3.5) : 0
  }

  // 4. Towns of varied size along the trunks, more on busy ones and good land, with gaps.
  for (const road of roads)
    along(
      road,
      () => 1.5 + rand() * 4,
      (x, y, fx, fy) => {
        const busy = busyness(fx, fy),
          v = direction(x, y)
        // Busy trunks are chains of towns; minor ones have long gaps.
        if (rand() > (0.1 + 0.75 * busy * busy + Math.min(0.25, hinterland[cell(x, y)] * 0.4)) * (0.5 + 0.5 * clustered(v))) return
        if (near(v, x, y, 1.5)) return
        add({ x, y, v, size: Math.min(smallest * 3, smallest * 0.3 * Math.exp(normal()) * (1 + 2 * busy)), kind: 1 })
      },
    )
  // Coastal strings and market towns in good country.
  const coastalKey = new Float32Array(gcount)
  for (let i = 0; i < gcount; i++) if (key[i] > 0 && coastDistance[i] < 2.5 && hinterland[i] > 0.12) coastalKey[i] = key[i]
  for (const c of topKeys(coastalKey, cityCount * 3)) {
    const { x, y } = texelOf(c),
      v = direction(x, y)
    if (!near(v, x, y, 2.2)) add({ x, y, v, size: Math.min(smallest * 2, smallest * 0.25 * Math.exp(normal() * 1.1)), kind: 1 })
  }
  for (const c of topKeys(key, cityCount * 5)) {
    const { x, y } = texelOf(c),
      v = direction(x, y)
    if (hinterland[c] >= 0.1 && !near(v, x, y, 3))
      add({ x, y, v, size: Math.min(smallest * 2, smallest * 0.25 * Math.exp(normal() * 1.1)), kind: 1 })
  }

  // Local roads from the larger places to their neighbours; quiet lanes are not lit.
  const hubs = places.filter(place => place.kind === 0 || place.size > smallest * 0.35)
  const lanes: Road[] = []
  for (const edge of neighbourEdges(hubs, 14, distance)) {
    const a = hubs[edge.a],
      b = hubs[edge.b]
    if ((a.kind === 0 && b.kind === 0) || Math.max(a.size, b.size) < smallest * 0.6 || !reachable(a, b, edge.d)) continue
    const road = route(a, b, gravity(a, b, edge.d))
    if (road) lanes.push(road)
  }
  // Villages along lanes, in clusters with gaps between.
  for (const road of lanes)
    along(
      road,
      () => 1.5 + rand() * 4,
      (x, y) => {
        const v = direction(x, y)
        if (rand() > (0.15 + Math.min(0.45, hinterland[cell(x, y)])) * clustered(v)) return
        add({ x, y, v, size: smallest * 0.08 * Math.exp(normal() * 0.9), kind: 2 })
      },
    )
  // Villages off the roads, clustered in good country.
  for (const c of topKeys(key, cityCount * 8)) {
    const { x, y } = texelOf(c),
      v = direction(x, y)
    if (rand() < clustered(v) && !near(v, x, y, 0.8)) add({ x, y, v, size: smallest * 0.06 * Math.exp(normal() * 0.9), kind: 2 })
  }

  // 5. Bake.
  const light = new Float32Array(count)
  const splat = (cx: number, cy: number, sigma: number, amount: number) => {
    const reach = Math.ceil(sigma * 2.6),
      y0 = Math.round(cy),
      x0 = Math.round(cx),
      inverse = 1 / (sigma * sigma),
      scale = amount * inverse
    for (let dy = -reach; dy <= reach; dy++) {
      const y = y0 + dy
      if (y < 0 || y >= height) continue
      const c = cosLat[y],
        rx = Math.ceil(reach / c),
        ey = y - cy,
        row = y * width
      for (let dx = -rx; dx <= rx; dx++) {
        const ex = (x0 + dx - cx) * c
        const r2 = (ex * ex + ey * ey) * inverse
        if (r2 <= 6.8) light[row + wrapX(x0 + dx)] += Math.exp(-r2 * 0.5) * scale
      }
    }
  }
  // Suburbs follow main roads out of the centre. In larger cities a ring road links the inner suburbs.
  const avenues: Road[] = []
  const sprawl = (place: Place) => {
    const s = place.size,
      r = radius(s),
      c = cosLat[place.y]
    const brightness = Math.pow(s, 0.72) * 13
    splat(place.x, place.y, 0.26 + r * 0.17, brightness * 0.25)
    splat(place.x, place.y, r * 0.62, brightness * 0.2)
    // Use the exits of routed roads first, then add local avenues.
    const angles = (roadsFrom.get(place) ?? []).map(([dx, dy]) => Math.atan2(dy, dx * c))
    const arms = Math.round(2 + 8 * Math.sqrt(s))
    while (angles.length < arms) angles.push((rand() * 2 - 1) * Math.PI)
    angles.sort((a, b) => a - b)
    const ring = r * (0.62 + rand() * 0.34)
    const belt: Road = []
    for (const angle of angles) {
      const spoke: Road = [[place.x + 0.5, place.y + 0.5]]
      const far = r * (1.25 + rand() * 1.5)
      const curve = (rand() - 0.5) * 0.5
      const power = (brightness / angles.length) * (0.16 + rand() * 0.39)
      // Two steps to the inner suburbs, three to the edge of town.
      for (let t = 1; t <= 5; t++) {
        const d = t <= 2 ? (ring * t) / 2 : ring + ((far - ring) * (t - 2)) / 3
        const a = angle + (curve * d) / far
        const x = place.x + (Math.cos(a) * d) / c,
          y = place.y + Math.sin(a) * d
        if (!land[Math.round(y) * width + wrapX(Math.round(x))]) break
        const point: [number, number] = [x + 0.5, y + 0.5]
        spoke.push(point)
        if (t === 2) belt.push(point)
        const junction = t === 2 || t === 5
        splat(x, y, 0.35 + r * 0.05, power * (junction ? 0.34 : 0.11))
      }
      if (spoke.length >= 3 && r > 1.4) avenues.push(spoke)
    }
    if (r > 2.2 && belt.length >= 4) {
      belt.push(belt[0])
      avenues.push(chaikin(belt))
    }
  }
  for (const place of places) {
    if (place.kind === 0) sprawl(place)
    else {
      const power = Math.pow(place.size, 0.7) * (place.kind === 1 ? 4 : 1.5)
      splat(place.x + rand() - 0.5, place.y + rand() - 0.5, 0.38 + Math.sqrt(place.size) * 2, power)
    }
  }
  // Development follows the actual bends of busy routes. Short runs of lights
  // with gaps and a few scattered neighbours give even minor junctions a centre.
  const network = roads.concat(lanes)
  for (const road of network)
    along(
      road,
      () => 0.65 + rand() * 1.8,
      (x, y, fx, fy) => {
        const busy = busyness(fx, fy)
        if (rand() > busy * (0.4 + clustered(direction(x, y)))) return
        const power = (0.006 + 0.05 * rand() ** 2) * busy
        splat(fx - 0.5, fy - 0.5, 0.42, power)
        for (let k = 0; k < 2; k++) {
          const dx = (normal() * 2.8) / cosLat[y],
            dy = normal() * 2.8
          splat(x + dx, y + dy, 0.42, power * rand() * 0.45)
        }
      },
    )
  // A faint rural glow over developed land, which the shader breaks into specks; lights stop at the shore.
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / 2 - 0.5)),
      y0 = Math.floor(fy),
      ty = fy - y0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!land[i]) {
        light[i] *= 0.15
        continue
      }
      const fx = (x + 0.5) / 2 - 0.5 + gw,
        x0 = Math.floor(fx),
        tx = fx - x0,
        a = y0 * gw + (x0 % gw),
        b = y0 * gw + ((x0 + 1) % gw)
      const top = habitable[a] * (1 - tx) + habitable[b] * tx,
        bottom = habitable[a + gw] * (1 - tx) + habitable[b + gw] * tx
      light[i] += Math.min(0.016, (top + (bottom - top) * ty) * 0.005)
    }
  }

  // Roads as local lines: each texel near a road keeps the nearest segment's
  // direction and signed offset, so the shader draws thin lines without blur.
  const out = new Uint8Array(count * 4)
  const roadDistance = new Float32Array(count).fill(ROAD_RANGE)
  const bakeRoad = (p: Road, traffic?: number) => {
    for (let k = 1; k < p.length; k++) {
      const [ax, ay] = p[k - 1],
        [bx, by] = p[k]
      const level = traffic ?? Math.max(busyness(ax, ay), busyness(bx, by))
      // Quiet lanes carry villages but no lit line.
      if (level <= 0.12) continue
      const code = Math.round(Math.min(1, level) * 255)
      const minY = Math.max(0, Math.floor(Math.min(ay, by) - ROAD_RANGE)),
        maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + ROAD_RANGE))
      // The segment's direction at its own latitude; segments are short, so it holds across their rows.
      const mid = cosLat[Math.max(0, Math.min(height - 1, Math.floor((ay + by) / 2)))]
      let angle = Math.atan2(by - ay, (bx - ax) * mid)
      if (angle < 0) angle += Math.PI
      if (angle >= Math.PI) angle -= Math.PI
      const nx = -Math.sin(angle),
        ny = Math.cos(angle),
        angleCode = Math.min(255, Math.round((angle / Math.PI) * 256))
      for (let y = minY; y <= maxY; y++) {
        const c = cosLat[y],
          sx = (bx - ax) * c,
          sy = by - ay,
          length2 = sx * sx + sy * sy
        if (length2 < 1e-12) continue
        const reach = ROAD_RANGE / c,
          py = y + 0.5 - ay,
          row = y * width
        const maxX = Math.ceil(Math.max(ax, bx) + reach)
        for (let x = Math.floor(Math.min(ax, bx) - reach); x <= maxX; x++) {
          // Texel centres sit on integers + 0.5 in field coordinates; horizontal scaled by latitude.
          const px = (x + 0.5 - ax) * c
          const t = Math.max(0, Math.min(1, (px * sx + py * sy) / length2))
          const ex = px - sx * t,
            ey = py - sy * t,
            d = Math.sqrt(ex * ex + ey * ey)
          const i = row + wrapX(x)
          if (d >= roadDistance[i]) continue
          roadDistance[i] = d
          // The line through the segment, from this texel's centre.
          const o = i * 4
          out[o + 1] = Math.max(1, Math.min(255, Math.round(128 - ((px * nx + py * ny) / ROAD_RANGE) * 127)))
          out[o + 2] = angleCode
          out[o + 3] = code
        }
      }
    }
  }
  for (const road of network) bakeRoad(road)
  for (const avenue of avenues) bakeRoad(avenue, 0.52)
  for (let i = 0; i < count; i++) out[i * 4] = Math.round(Math.sqrt(Math.min(1, light[i] / LIGHT_SCALE)) * 255)
  return { map: out, cities: cities.length, places: places.length, roads: network.length }
}

/** `x` shifted by whole turns to lie within half a turn of `near`. */
function unwrap(x: number, near: number, width: number) {
  while (x - near > width / 2) x -= width
  while (x - near < -width / 2) x += width
  return x
}

/** Passes of Chaikin corner cutting. */
function chaikin(points: Road, passes = 2) {
  let p = points
  for (let pass = 0; pass < passes && p.length >= 3; pass++) {
    const q: Road = [p[0]]
    for (let k = 0; k < p.length - 1; k++) {
      const [ax, ay] = p[k],
        [bx, by] = p[k + 1]
      q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75])
    }
    q.push(p[p.length - 1])
    p = q
  }
  return p
}

/** Places bucketed by field texel position, for neighbour queries within a range in texels. */
class PlaceIndex {
  static readonly SIZE = 16
  buckets = new Map<number, Place[]>()
  columns: number
  rows: number
  constructor(
    readonly width: number,
    readonly height: number,
    readonly cosLat: Float32Array,
  ) {
    this.columns = Math.ceil(width / PlaceIndex.SIZE)
    this.rows = Math.ceil(height / PlaceIndex.SIZE)
  }
  add(place: Place) {
    const key = Math.floor(place.y / PlaceIndex.SIZE) * this.columns + Math.floor(place.x / PlaceIndex.SIZE)
    const list = this.buckets.get(key)
    if (list) list.push(place)
    else this.buckets.set(key, [place])
  }
  /** True if `test` holds for any place within `range` texels of (x, y); places beyond may be tested too. */
  any(x: number, y: number, range: number, test: (place: Place) => boolean) {
    const size = PlaceIndex.SIZE
    const y0 = Math.max(0, Math.floor((y - range) / size)),
      y1 = Math.min(this.rows - 1, Math.floor((y + range) / size))
    // The row nearest a pole within range sets how many columns the range spans.
    const poleward = Math.min(this.height - 1, Math.round(Math.abs(y + 0.5 - this.height / 2) + range + this.height / 2))
    const span = Math.min(Math.ceil(range / Math.max(0.05, this.cosLat[poleward]) / size) + 1, (this.columns - 1) >> 1)
    const column = Math.floor(x / size)
    for (let by = y0; by <= y1; by++)
      for (let k = -span; k <= span; k++) {
        const list = this.buckets.get(by * this.columns + ((((column + k) % this.columns) + this.columns) % this.columns))
        if (list) for (const place of list) if (test(place)) return true
      }
    return false
  }
}

/**
 * The relative neighbourhood graph of places closer than `reach` texels, heaviest gravity first:
 * a and b are linked unless some third place is closer to both than they are to each other.
 */
function neighbourEdges(list: Place[], reach: number, distance: (a: Vec, b: Vec) => number) {
  const order = list.map((_, k) => k).sort((a, b) => list[a].y - list[b].y)
  const neighbours = list.map(() => new Map<number, number>())
  // Sweep by row: only pairs within `reach` rows are measured.
  for (let p = 0; p < order.length; p++)
    for (let q = p + 1; q < order.length && list[order[q]].y - list[order[p]].y <= reach; q++) {
      const a = order[p],
        b = order[q],
        d = distance(list[a].v, list[b].v)
      if (d >= reach) continue
      neighbours[a].set(b, d)
      neighbours[b].set(a, d)
    }
  const edges: { a: number; b: number; d: number }[] = []
  for (let a = 0; a < list.length; a++)
    for (const [b, d] of neighbours[a]) {
      if (b <= a) continue
      let blocked = false
      for (const [k, da] of neighbours[a])
        if (k !== b && da < d && (neighbours[b].get(k) ?? Infinity) < d) {
          blocked = true
          break
        }
      if (!blocked) edges.push({ a, b, d })
    }
  const weight = (e: { a: number; b: number; d: number }) => (list[e.a].size * list[e.b].size) / (e.d * e.d + 25)
  return edges.sort((p, q) => weight(q) - weight(p))
}

/** Indices of the `k` largest positive keys (all in (0, 1]), largest first. */
function topKeys(key: Float32Array, k: number) {
  const bins = 65536,
    histogram = new Uint32Array(bins)
  for (let i = 0; i < key.length; i++) if (key[i] > 0) histogram[Math.min(bins - 1, (key[i] * bins) | 0)]++
  let threshold = bins,
    found = 0
  while (threshold > 0 && found < k) found += histogram[--threshold]
  const chosen: number[] = []
  for (let i = 0; i < key.length; i++) if (key[i] > 0 && Math.min(bins - 1, (key[i] * bins) | 0) >= threshold) chosen.push(i)
  chosen.sort((a, b) => key[b] - key[a])
  return chosen.slice(0, k)
}
