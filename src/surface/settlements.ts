import { fbm } from '../generator/noise.js'
import { MinHeap } from './landMaps.js'

/*
 * A baked settlement map for night lights, derived once from a solid world's
 * canonical field and land maps in the surface worker. Presentation only:
 * nothing here changes height, land/water, biomes or placement.
 *
 * 1. Habitability on the field grid: flat, temperate, watered lowland near
 *    coasts and rivers, with regional development so whole areas stay empty.
 * 2. Cities by weighted sampling, ranked by a lognormal potential and sized by
 *    rank (Zipf), with spacing that grows with size.
 * 3. Roads: least-cost paths on a half-resolution grid between neighbouring
 *    cities (a relative neighbourhood graph), heaviest gravity first. Built
 *    roads are cheap to reuse, so trunks are shared.
 * 4. Towns beaded along roads and coasts, villages scattered by habitability,
 *    satellites and sprawl around cities biased along their roads.
 * 5. Bake at field resolution: light density (R) and, near roads, the
 *    nearest road as a local line (G offset, B angle) with its traffic (A).
 */

export const SETTLEMENTS_VERSION = 1
/** Road distance field range, in field texels (latitude rows). */
export const ROAD_RANGE = 1.6
/** Light density at full scale in the R channel, which is stored as sqrt(light / LIGHT_SCALE). */
export const LIGHT_SCALE = 3

export type SettlementPalette = Readonly<{
  snow: readonly [number, number, number]
  tundra: readonly [number, number, number]
  rock: readonly [number, number, number]
  desert: readonly [number, number, number]
}>

type Place = { x: number; y: number; v: [number, number, number]; size: number; kind: 0 | 1 | 2 }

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

export function buildSettlements(
  field: Uint8Array,
  biomes: Uint8Array,
  rivers: Uint8Array,
  width: number,
  height: number,
  sea: number,
  seed: number,
  palette?: SettlementPalette,
  debug?: { habitable?: Float32Array; phases?: Record<string, number> },
) {
  const count = width * height
  let mark = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    if (debug) (debug.phases ??= {})[name] = Math.round(now - mark)
    mark = now
  }
  const rand = random(seed ^ 0x5e771e)
  const wrapX = (x: number) => ((x % width) + width) % width
  const at = (x: number, y: number) => Math.max(0, Math.min(height - 1, y)) * width + wrapX(x)
  const cosLat = new Float32Array(height)
  for (let y = 0; y < height; y++) cosLat[y] = Math.max(0.02, Math.cos(((y + 0.5) / height - 0.5) * Math.PI))
  const direction = (x: number, y: number): [number, number, number] => {
    const lat = ((y + 0.5) / height - 0.5) * Math.PI,
      lon = ((x + 0.5) / width - 0.5) * Math.PI * 2
    return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
  }
  /** Great-circle distance in latitude texels. */
  const texelsPerRadian = height / Math.PI
  const distance = (a: [number, number, number], b: [number, number, number]) =>
    Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * texelsPerRadian

  // Height as the shader reconstructs it at texel centres; land as it decides it.
  const tmp = new Float32Array(count),
    smooth = new Float32Array(count)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      tmp[y * width + x] = (field[at(x - 1, y) * 4] + 4 * field[(y * width + x) * 4] + field[at(x + 1, y) * 4]) / (6 * 255)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) smooth[y * width + x] = (tmp[at(x, y - 1)] + 4 * tmp[y * width + x] + tmp[at(x, y + 1)]) / 6
  const land = new Uint8Array(count)
  for (let i = 0; i < count; i++) land[i] = smooth[i] > sea + 0.002 ? 1 : 0

  // Distance to the sea in texels (two-pass chamfer, horizontal steps scaled by latitude).
  const coastDistance = new Float32Array(count)
  for (let i = 0; i < count; i++) coastDistance[i] = land[i] ? 1e6 : 0
  for (let pass = 0; pass < 2; pass++) {
    const s = pass === 0 ? -1 : 1
    for (let k = 0; k < height; k++) {
      const y = pass === 0 ? k : height - 1 - k,
        row = y * width,
        c = cosLat[y],
        diagonal = Math.sqrt(c * c + 1)
      const other = y + s >= 0 && y + s < height ? (y + s) * width : -1
      for (let k2 = 0; k2 < width; k2++) {
        const x = pass === 0 ? k2 : width - 1 - k2,
          i = row + x
        if (!land[i]) continue
        const xs = x + s < 0 ? width - 1 : x + s >= width ? 0 : x + s
        let best = Math.min(coastDistance[i], coastDistance[row + xs] + c)
        if (other >= 0) {
          const left = x === 0 ? width - 1 : x - 1,
            right = x === width - 1 ? 0 : x + 1
          best = Math.min(
            best,
            coastDistance[other + x] + 1,
            coastDistance[other + left] + diagonal,
            coastDistance[other + right] + diagonal,
          )
        }
        coastDistance[i] = best
      }
    }
  }

  lap('coast')
  // Habitability: 0 on water, ice, snow, desert and mountains.
  const tone = (i: number, colour: readonly [number, number, number]) => {
    const r = biomes[i * 4] / 255 - colour[0],
      g = biomes[i * 4 + 1] / 255 - colour[1],
      b = biomes[i * 4 + 2] / 255 - colour[2]
    return Math.exp(-(r * r + g * g + b * b) / 0.004)
  }
  const habitable = new Float32Array(count)
  const riverStrength = new Float32Array(count)
  for (let i = 0; i < count; i++) if (rivers[i * 4] & 16) riverStrength[i] = rivers[i * 4 + 1] / 255
  for (let y = 0; y < height; y++) {
    if (cosLat[y] < 0.2) continue
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!land[i]) continue
      const altitude = (smooth[i] - sea) / (1 - sea)
      const slope = Math.hypot((smooth[at(x + 1, y)] - smooth[at(x - 1, y)]) / cosLat[y], smooth[at(x, y + 1)] - smooth[at(x, y - 1)]) * 0.5
      const moisture = field[i * 4 + 1] / 255,
        ice = biomes[i * 4 + 3] / 255
      let climate = (1 - ice) * smoothstep(0.1, 0.38, moisture) * (1 - 0.35 * smoothstep(0.82, 1, moisture))
      if (palette)
        climate *=
          1 -
          Math.min(1, tone(i, palette.snow) + 0.8 * tone(i, palette.tundra) + 0.7 * tone(i, palette.rock) + 0.9 * tone(i, palette.desert))
      const lowland = Math.exp(-altitude / 0.16) * (1 - smoothstep(0.004, 0.02, slope) * 0.85)
      const coast = 1 + 1.3 * Math.exp(-coastDistance[i] / 1.6)
      habitable[i] = climate * lowland * coast * (1 + 1.5 * riverStrength[i])
    }
  }
  // River mouths and confluences of large rivers draw cities.
  for (let i = 0; i < count; i++)
    if (rivers[i * 4] & 16 && !land[i] && riverStrength[i] > 0.3) {
      const x = i % width,
        y = (i - x) / width
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const j = at(x + dx, y + dy)
          if (land[j]) habitable[j] *= 1 + 2.5 * riverStrength[i]
        }
    }
  // Regional development: whole regions are busy or nearly empty.
  // Smooth at this scale, so a coarse grid sampled bilinearly is enough.
  const cw = width >> 3,
    ch = height >> 3,
    development = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++)
      development[y * cw + x] = smoothstep(0.32, 0.68, fbm(direction(x * 8 + 3.5, y * 8 + 3.5), 2.2, seed ^ 0xc171e5, 3))
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(ch - 1.001, (y + 0.5) / 8 - 0.5)),
      y0 = Math.floor(fy),
      ty = fy - y0
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (habitable[i] <= 0) continue
      const fx = (x + 0.5) / 8 - 0.5 + cw,
        x0 = Math.floor(fx),
        tx = fx - x0,
        xa = x0 % cw,
        xb = (x0 + 1) % cw
      const top = development[y0 * cw + xa] * (1 - tx) + development[y0 * cw + xb] * tx,
        bottom = development[(y0 + 1) * cw + xa] * (1 - tx) + development[(y0 + 1) * cw + xb] * tx
      habitable[i] *= 0.14 + 0.86 * (top + (bottom - top) * ty)
    }
  }

  if (debug) debug.habitable = habitable
  lap('habitable')
  // Hinterland: habitability gathered over a few texels, so cities sit in good regions.
  const hinterland = boxBlur(habitable, width, height, 4)

  // 2. Cities: weighted candidates, ranked by a lognormal potential, spaced by size.
  let total = 0
  for (let i = 0; i < count; i++) total += habitable[i] * cosLat[(i / width) | 0]
  // Weighted sampling without replacement (Efraimidis and Spirakis): the largest keys win.
  const key = new Float32Array(count)
  for (let i = 0; i < count; i++) if (habitable[i] > 0.02) key[i] = Math.pow(rand(), 1 / habitable[i])
  const candidates = Array.from(topKeys(key, 2500), i => {
    const x = i % width,
      y = (i - x) / width
    const normal = Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(Math.PI * 2 * rand())
    return { x, y, potential: (hinterland[i] + habitable[i] * 0.3) * Math.exp(normal * 0.9) }
  })
  candidates.sort((a, b) => b.potential - a.potential)
  // Settled area scales the number of cities, so archipelagos stay sparse.
  const cityCount = Math.max(6, Math.min(320, Math.round(total / 100)))
  const places: Place[] = []
  const radius = (size: number) => 0.7 + 5.5 * Math.sqrt(size)
  for (const candidate of candidates) {
    if (places.length >= cityCount) break
    const size = 1 / Math.pow(places.length + 1, 1.05)
    const v = direction(candidate.x, candidate.y)
    let crowded = false
    for (const other of places)
      if (distance(v, other.v) < 2.5 + 2.2 * (radius(size) + radius(other.size))) {
        crowded = true
        break
      }
    if (!crowded) places.push({ x: candidate.x, y: candidate.y, v, size, kind: 0 })
  }
  const cities = places.slice()

  lap('cities')
  // 3. Roads on a half-resolution grid.
  const gw = width >> 1,
    gh = height >> 1,
    gcount = gw * gh
  const gcos = new Float32Array(gh)
  for (let y = 0; y < gh; y++) gcos[y] = Math.max(0.05, Math.cos(((y + 0.5) / gh - 0.5) * Math.PI))
  const cost = new Float32Array(gcount)
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      let landCount = 0,
        slope = 0,
        altitude = 0,
        ice = 0
      for (let k = 0; k < 4; k++) {
        const fx = x * 2 + (k & 1),
          fy = y * 2 + (k >> 1),
          i = fy * width + fx
        landCount += land[i]
        altitude += Math.max(0, smooth[i] - sea)
        ice += biomes[i * 4 + 3] / 255
        slope +=
          Math.abs(smooth[at(fx + 1, fy)] - smooth[at(fx - 1, fy)]) / cosLat[fy] + Math.abs(smooth[at(fx, fy + 1)] - smooth[at(fx, fy - 1)])
      }
      cost[y * gw + x] = landCount < 2 ? 40 : 1 + slope * 30 + (altitude / 4 / (1 - sea)) * 6 + (ice / 4) * 15
    }
  const onRoad = new Uint8Array(gcount)
  const ROAD_DISCOUNT = 0.3

  lap('cost')
  const index = new PlaceIndex(width, height, cosLat)
  for (const city of cities) index.add(city)

  const heap = new MinHeap(gcount)
  const score = new Float32Array(gcount),
    stamp = new Int32Array(gcount),
    from = new Int32Array(gcount)
  let search = 0
  const grid = (place: Place) => Math.min(gh - 1, place.y >> 1) * gw + Math.min(gw - 1, place.x >> 1)
  const gridDirection = (i: number): [number, number, number] => {
    const x = i % gw,
      y = (i - x) / gw
    return direction(x * 2 + 0.5, y * 2 + 0.5)
  }
  const traffic = new Float32Array(gcount)
  /** Least-cost road between two places on the half-resolution grid, in field texels; null if too costly. */
  const route = (a: Place, b: Place, gravity: number): [number, number][] | null => {
    const startIndex = grid(a),
      goalIndex = grid(b)
    if (startIndex === goalIndex) return null
    const goalV = gridDirection(goalIndex)
    const straight = distance(gridDirection(startIndex), goalV) / 2
    // Heuristic in grid steps at the cheapest (road) rate: admissible.
    const heuristic = (i: number) => (distance(gridDirection(i), goalV) / 2) * ROAD_DISCOUNT * 0.999
    search++
    heap.size = 0
    stamp[startIndex] = search
    score[startIndex] = 0
    from[startIndex] = -1
    heap.push(heuristic(startIndex), startIndex)
    let found = false,
      expanded = 0
    const limit = straight * 3 + 12
    while (heap.size) {
      const i = heap.pop()
      if (i === goalIndex) {
        found = true
        break
      }
      if (++expanded > 40000) break
      const x = i % gw,
        y = (i - x) / gw
      const here = score[i]
      if (here > limit) break
      for (let d = 0; d < 8; d++) {
        const ny = y + DY[d]
        if (ny < 0 || ny >= gh) continue
        const nx = (x + DX[d] + gw) % gw,
          j = ny * gw + nx
        const run = d & 1 ? Math.sqrt(gcos[y] * gcos[y] + 1) : DX[d] ? gcos[y] : 1
        const next = here + run * (cost[j] + cost[i]) * 0.5 * (onRoad[j] && onRoad[i] ? ROAD_DISCOUNT : 1)
        if (stamp[j] === search && score[j] <= next) continue
        stamp[j] = search
        score[j] = next
        from[j] = i
        heap.push(next + heuristic(j), j)
      }
    }
    // Too costly (around a range or across open sea): leave the places unlinked.
    if (!found || score[goalIndex] > limit) return null
    const path: number[] = []
    for (let i = goalIndex; i >= 0; i = from[i]) path.push(i)
    path.reverse()
    // Points in field texel coordinates, unwrapped in x, gently displaced so they do not follow the grid.
    const points: [number, number][] = []
    for (const i of path) {
      const x = i % gw,
        y = (i - x) / gw
      const v = gridDirection(i)
      let fx = x * 2 + 0.5 + (fbm(v, 60, seed ^ 0x3a1, 2) - 0.5) * 2.4
      const fy = y * 2 + 0.5 + (fbm(v, 60, seed ^ 0x3a2, 2) - 0.5) * 2.4
      if (points.length) {
        const px = points[points.length - 1][0]
        while (fx - px > width / 2) fx -= width
        while (fx - px < -width / 2) fx += width
      }
      points.push([fx, fy])
      onRoad[i] = 1
      traffic[i] += gravity
    }
    points[0] = [a.x + 0.5, a.y + 0.5]
    let ex = b.x + 0.5
    const last = points[points.length - 2] ?? points[0]
    while (ex - last[0] > width / 2) ex -= width
    while (ex - last[0] < -width / 2) ex += width
    points[points.length - 1] = [ex, b.y + 0.5]
    return chaikin(points)
  }

  // Trunk roads: neighbouring cities, heaviest gravity first, so later routes share trunks.
  const roads: [number, number][][] = []
  for (const edge of neighbourEdges(cities, 70, distance)) {
    const a = cities[edge.a],
      b = cities[edge.b]
    const road = route(a, b, (a.size * b.size) / (edge.d * edge.d + 25))
    if (road) roads.push(road)
  }
  lap('trunks')
  // Traffic per road point: the sum over trunks sharing its grid cell.
  const roadTraffic = (x: number, y: number) =>
    traffic[Math.max(0, Math.min(gh - 1, Math.floor(y / 2))) * gw + ((Math.floor(wrapX(x) / 2) + gw) % gw)]
  let maxTraffic = 0
  for (let i = 0; i < gcount; i++) maxTraffic = Math.max(maxTraffic, traffic[i])

  // 4. Towns beaded along roads, more on busy trunks and good land.
  const smallest = cities.length ? cities[cities.length - 1].size : 0.01
  const near = (v: [number, number, number], x: number, y: number, range: number) =>
    index.any(x, y, range + 6, other => distance(v, other.v) < range + radius(other.size) * 0.8)
  const add = (place: Place) => {
    places.push(place)
    index.add(place)
  }
  /** Calls `visit` at intervals of `spacing()` texels along a road. */
  const along = (road: [number, number][], spacing: () => number, visit: (x: number, y: number, fx: number, fy: number) => void) => {
    let travelled = spacing() * rand(),
      next = spacing()
    for (let k = 1; k < road.length; k++) {
      const [ax, ay] = road[k - 1],
        [bx, by] = road[k]
      travelled += Math.hypot((bx - ax) * cosLat[Math.max(0, Math.min(height - 1, Math.round(by)))], by - ay)
      if (travelled < next) continue
      travelled = 0
      next = spacing()
      const x = wrapX(Math.floor(bx)),
        y = Math.max(0, Math.min(height - 1, Math.floor(by)))
      if (land[y * width + x]) visit(x, y, bx, by)
    }
  }
  for (const road of roads)
    along(
      road,
      () => 1.2 + rand() * 2.4,
      (x, y, fx, fy) => {
        const i = y * width + x
        const busy = Math.sqrt(roadTraffic(fx, fy) / Math.max(1e-9, maxTraffic))
        if (rand() > 0.35 + 0.4 * busy + Math.min(0.4, hinterland[i] * 0.6)) return
        const v = direction(x, y)
        if (near(v, x, y, 1.3)) return
        add({ x, y, v, size: smallest * (0.15 + 0.85 * Math.pow(rand(), 2.5)) * (1 + 3 * busy), kind: 1 })
      },
    )
  // Coastal strings and market towns in good country.
  const coastalKey = key.map((value, i) => (coastDistance[i] < 1.5 && hinterland[i] > 0.12 ? value : 0))
  for (const i of topKeys(coastalKey, Math.round(cityCount * 4))) {
    const x = i % width,
      y = (i - x) / width,
      v = direction(x, y)
    if (near(v, x, y, 1.8)) continue
    add({ x, y, v, size: smallest * (0.1 + 0.9 * Math.pow(rand(), 3)), kind: 1 })
  }
  for (const i of topKeys(key, Math.round(cityCount * 5))) {
    const x = i % width,
      y = (i - x) / width,
      v = direction(x, y)
    if (hinterland[i] < 0.1 || near(v, x, y, 3)) continue
    add({ x, y, v, size: smallest * (0.1 + 0.6 * Math.pow(rand(), 3)), kind: 1 })
  }
  lap('towns')

  // Local roads between neighbouring towns; villages sit along them.
  const towns = places.filter(place => place.kind === 1 || place.size > smallest * 2)
  const local: [number, number][][] = []
  for (const edge of neighbourEdges(towns, 14, distance)) {
    const a = towns[edge.a],
      b = towns[edge.b]
    if (a.kind === 0 && b.kind === 0) continue
    const road = route(a, b, 0)
    if (road) local.push(road)
  }
  lap('local')
  for (const road of local)
    along(
      road,
      () => 0.8 + rand() * 1.6,
      (x, y) => {
        const i = y * width + x
        if (rand() > 0.25 + Math.min(0.5, hinterland[i])) return
        add({ x, y, v: direction(x, y), size: smallest * 0.25 * Math.pow(rand(), 1.5), kind: 2 })
      },
    )
  roads.push(...local)
  // Villages scattered by habitability; no spacing, they are faint.
  for (const i of topKeys(key, Math.round(cityCount * 6))) {
    const x = i % width,
      y = (i - x) / width
    places.push({ x, y, v: direction(x, y), size: smallest * 0.15 * Math.pow(rand(), 2), kind: 2 })
  }

  lap('towns')
  // 5. Bake.
  const light = new Float32Array(count)
  const splat = (cx: number, cy: number, sigma: number, amount: number) => {
    const reach = Math.ceil(sigma * 2.6),
      y0 = Math.round(cy)
    const scale = amount / (sigma * sigma)
    for (let dy = -reach; dy <= reach; dy++) {
      const y = y0 + dy
      if (y < 0 || y >= height) continue
      const c = cosLat[y],
        rx = Math.ceil(reach / c)
      for (let dx = -rx; dx <= rx; dx++) {
        const x = Math.round(cx) + dx
        const ex = (x - cx) * c,
          ey = y - cy
        const r2 = (ex * ex + ey * ey) / (sigma * sigma)
        if (r2 > 6.8) continue
        const w = Math.exp(-r2 * 0.5) * scale
        const i = y * width + wrapX(x)
        light[i] += w
      }
    }
  }
  // Roads leaving each city, as unit directions, for sprawl along them.
  const roadsFrom = new Map<Place, [number, number][]>()
  for (const p of roads) {
    if (p.length < 4) continue
    for (const [end, toward] of [
      [p[0], p[Math.min(p.length - 1, 12)]],
      [p[p.length - 1], p[Math.max(0, p.length - 13)]],
    ] as const) {
      const city = cities.find(c => Math.abs(wrapX(end[0] - 0.5) - c.x) < 0.6 && Math.abs(end[1] - 0.5 - c.y) < 0.6)
      if (!city) continue
      const list = roadsFrom.get(city) ?? []
      list.push([toward[0] - end[0], toward[1] - end[1]])
      roadsFrom.set(city, list)
    }
  }
  const sprawl = (place: Place) => {
    const s = place.size,
      r = radius(s)
    const brightness = Math.pow(s, 0.7) * 30
    // Bright core and dimmer suburbs.
    splat(place.x, place.y, r * 0.35, brightness * 0.35)
    splat(place.x, place.y, r * 0.8, brightness * 0.4)
    // Irregular lobes and satellite towns, more along the roads that leave the city.
    const directions = roadsFrom.get(place) ?? []
    const lobes = Math.round(3 + 10 * Math.sqrt(s))
    for (let k = 0; k < lobes; k++) {
      let angle = rand() * Math.PI * 2
      if (directions.length && rand() < 0.7) {
        const [dx, dy] = directions[Math.floor(rand() * directions.length)]
        angle = Math.atan2(dy, dx * cosLat[place.y]) + (rand() - 0.5) * 0.5
      }
      const far = r * (0.5 + rand() * 1.6),
        steps = 3
      for (let t = 1; t <= steps; t++) {
        const d = (far * t) / steps
        const px = place.x + (Math.cos(angle) * d) / cosLat[place.y],
          py = place.y + Math.sin(angle) * d
        splat(px, py, r * (0.28 - t * 0.05), (brightness * 0.12) / (1 + t))
      }
      if (rand() < 0.5) {
        const d = r * (1.5 + rand() * 1.8)
        splat(place.x + (Math.cos(angle) * d) / cosLat[place.y], place.y + Math.sin(angle) * d, 0.6, brightness * 0.03)
      }
    }
  }
  for (const place of places) {
    if (place.kind === 0) sprawl(place)
    else splat(place.x + rand() - 0.5, place.y + rand() - 0.5, 0.45 + Math.sqrt(place.size) * 3, Math.pow(place.size, 0.7) * 30)
  }
  // A faint rural glow over developed land, which the shader breaks into specks.
  for (let i = 0; i < count; i++) light[i] += Math.min(0.05, habitable[i] * 0.02)
  // Lights only on land; a harbour's glow stops at the shore.
  for (let i = 0; i < count; i++) if (!land[i]) light[i] *= 0.15

  lap('splat')
  // Roads as local lines: each texel near a road keeps the nearest segment's
  // direction and signed offset, so the shader draws thin lines without blur.
  const roadDistance = new Float32Array(count).fill(ROAD_RANGE),
    roadOffset = new Float32Array(count),
    roadAngle = new Float32Array(count),
    roadLevel = new Float32Array(count)
  for (const p of roads) {
    for (let k = 1; k < p.length; k++) {
      const [ax, ay] = p[k - 1],
        [bx, by] = p[k]
      const level = Math.sqrt(Math.max(roadTraffic(ax, ay), roadTraffic(bx, by)) / Math.max(1e-9, maxTraffic))
      const minY = Math.max(0, Math.floor(Math.min(ay, by) - ROAD_RANGE)),
        maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + ROAD_RANGE))
      for (let y = minY; y <= maxY; y++) {
        const c = cosLat[y],
          reach = ROAD_RANGE / c
        const sx = (bx - ax) * c,
          sy = by - ay,
          length = Math.hypot(sx, sy)
        if (length < 1e-6) continue
        let angle = Math.atan2(sy, sx)
        if (angle < 0) angle += Math.PI
        if (angle >= Math.PI) angle -= Math.PI
        const nx = -Math.sin(angle),
          ny = Math.cos(angle)
        const minX = Math.floor(Math.min(ax, bx) - reach),
          maxX = Math.ceil(Math.max(ax, bx) + reach)
        for (let x = minX; x <= maxX; x++) {
          // Texel centres sit on integers + 0.5 in field coordinates; horizontal scaled by latitude.
          const px = (x + 0.5 - ax) * c,
            py = y + 0.5 - ay
          const t = Math.max(0, Math.min(1, (px * sx + py * sy) / (length * length)))
          const d = Math.hypot(px - sx * t, py - sy * t)
          const i = y * width + wrapX(x)
          if (d >= roadDistance[i]) continue
          roadDistance[i] = d
          // The line through the segment, from this texel's centre.
          roadOffset[i] = -(px * nx + py * ny)
          roadAngle[i] = angle
          roadLevel[i] = level
        }
      }
    }
  }

  lap('roads')
  const out = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const o = i * 4
    out[o] = Math.round(Math.sqrt(Math.min(1, light[i] / LIGHT_SCALE)) * 255)
    if (roadDistance[i] < ROAD_RANGE) {
      out[o + 1] = Math.max(1, Math.min(255, Math.round(128 + (roadOffset[i] / ROAD_RANGE) * 127)))
      out[o + 2] = Math.min(255, Math.round((roadAngle[i] / Math.PI) * 256))
      out[o + 3] = Math.round(Math.min(1, roadLevel[i]) * 255)
    }
  }
  return { map: out, cities: cities.length, places: places.length, roads: roads.length }
}

const DX = [1, 1, 0, -1, -1, -1, 0, 1]
const DY = [0, 1, 1, 1, 0, -1, -1, -1]

/** Passes of Chaikin corner cutting. */
function chaikin(points: [number, number][], passes = 2) {
  let p = points
  for (let pass = 0; pass < passes && p.length >= 3; pass++) {
    const q: [number, number][] = [p[0]]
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
  constructor(
    readonly width: number,
    readonly height: number,
    readonly cosLat: Float32Array,
  ) {
    this.columns = Math.ceil(width / PlaceIndex.SIZE)
  }
  add(place: Place) {
    const key = Math.floor(place.y / PlaceIndex.SIZE) * this.columns + Math.floor(place.x / PlaceIndex.SIZE)
    const list = this.buckets.get(key)
    if (list) list.push(place)
    else this.buckets.set(key, [place])
  }
  /** True if `test` holds for any place within about `range` texels of (x, y). */
  any(x: number, y: number, range: number, test: (place: Place) => boolean) {
    const size = PlaceIndex.SIZE
    const y0 = Math.max(0, Math.floor((y - range) / size)),
      y1 = Math.min(Math.ceil(this.height / size) - 1, Math.floor((y + range) / size))
    const c = this.cosLat[Math.max(0, Math.min(this.height - 1, Math.round(Math.abs(y - this.height / 2) + range + this.height / 2)))]
    const reach = Math.min(this.columns, Math.ceil(range / Math.max(0.05, c) / size) + 1)
    const column = Math.floor(x / size)
    for (let by = y0; by <= y1; by++)
      for (let k = -reach; k <= reach && k < this.columns - reach + 1; k++) {
        const list = this.buckets.get(by * this.columns + ((((column + k) % this.columns) + this.columns) % this.columns))
        if (list) for (const place of list) if (test(place)) return true
      }
    return false
  }
}

type Distance = (a: [number, number, number], b: [number, number, number]) => number
/**
 * The relative neighbourhood graph of places closer than `reach` texels: a and b are linked
 * unless some third place is closer to both than they are to each other.
 */
function neighbourEdges(list: Place[], reach: number, distance: Distance) {
  const edges: { a: number; b: number; d: number }[] = []
  const neighbours = list.map(() => [] as { k: number; d: number }[])
  // Brute force within reach is fine for the few hundred to few thousand places here.
  for (let a = 0; a < list.length; a++)
    for (let b = a + 1; b < list.length; b++) {
      if (Math.abs(list[a].y - list[b].y) > reach) continue
      const d = distance(list[a].v, list[b].v)
      if (d >= reach) continue
      neighbours[a].push({ k: b, d })
      neighbours[b].push({ k: a, d })
    }
  for (let a = 0; a < list.length; a++)
    for (const { k: b, d } of neighbours[a]) {
      if (b <= a) continue
      let blocked = false
      for (const { k, d: da } of neighbours[a]) {
        if (k === b || da >= d) continue
        const db = neighbours[b].find(entry => entry.k === k)
        if (db && db.d < d) {
          blocked = true
          break
        }
      }
      if (!blocked) edges.push({ a, b, d })
    }
  edges.sort((p, q) => (list[q.a].size * list[q.b].size) / (q.d * q.d + 25) - (list[p.a].size * list[p.b].size) / (p.d * p.d + 25))
  return edges
}

/** Indices of the `k` largest positive keys, largest first. */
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

/** Wrapping box blur, twice; the vertical pass runs row by row with column sums. */
function boxBlur(source: Float32Array, width: number, height: number, radius: number) {
  const a = source.slice(),
    b = new Float32Array(source.length),
    sums = new Float64Array(width),
    span = radius * 2 + 1
  const row = (y: number) => Math.max(0, Math.min(height - 1, y)) * width
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < height; y++) {
      const r = y * width
      let sum = 0
      for (let k = -radius; k <= radius; k++) sum += a[r + ((k + width) % width)]
      for (let x = 0; x < width; x++) {
        b[r + x] = sum / span
        sum += a[r + ((x + radius + 1) % width)] - a[r + ((x - radius + width) % width)]
      }
    }
    sums.fill(0)
    for (let k = -radius; k <= radius; k++) {
      const r = row(k)
      for (let x = 0; x < width; x++) sums[x] += b[r + x]
    }
    for (let y = 0; y < height; y++) {
      const out = y * width,
        add = row(y + radius + 1),
        remove = row(y - radius)
      for (let x = 0; x < width; x++) {
        a[out + x] = sums[x] / span
        sums[x] += b[add + x] - b[remove + x]
      }
    }
  }
  return a
}
