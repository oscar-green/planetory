import {
  BIOMES,
  sampleGrid,
  traceContours,
  type Blueprint,
  type BlueprintGrid,
  type GasBlueprint,
  type Polylines,
  type SolidBlueprint,
} from 'planetory'

/*
 * Line art derived from a blueprint, in the worker: isolines, hatching,
 * streamlines and storm spirals, all as polylines on the sphere. Drawing them
 * is the page's job (draw.ts); everything here is data from the world.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2

export type SolidArt = {
  body: 'solid'
  /** Height isolines; tag 1 (low) to 6 (high). */
  contours: Polylines
  /** Depth isolines below the sea; tag 1 (shelf) to 3 (deep). */
  bathymetry: Polylines
  /** Isotherms; tag 1 (cold) to 4 (hot). */
  isotherms: Polylines
  /** Hatching per biome on the globe, and each biome's region outline for flat sheets. */
  hatches: Record<string, Polylines>
  regions: Polylines
  /** Lines of equal distance from the shore over the sea; tag 1 (near) to 4. */
  waterlines: Polylines
  /** Summits: longitude, latitude, altitude above the sea (0 to 1). */
  peaks: Float32Array
  /** Slope strokes for shading: longitude, latitude, uphill east and north (unit), slope. */
  hachures: Float32Array
  /** Wind streamlines; values run 0 to 1 along each line. */
  wind: Polylines
  /** Storm spirals, tagged with the storm's index; values 0 at the rim, 1 at the eye. */
  storms: Polylines
  /** Rivers above the drawing threshold, and their count. */
  rivers: number
}
export type GasArt = {
  body: 'gas'
  /** Brightness isolines that trace the folded band edges; tag 1 to 4. */
  bandEdges: Polylines
  /** The jet boundaries: one parallel per change of jet direction; tag is the direction above it. */
  belts: Polylines
  flow: Polylines
  /** Storm spirals (tag < 100) and their collars (tag 100 + index). */
  storms: Polylines
}
export type Art = SolidArt | GasArt

class LineSet {
  points: number[] = []
  values: number[] = []
  starts: number[] = [0]
  tags: number[] = []
  add(lon: number, lat: number, value = 0) {
    this.points.push(lon, lat)
    this.values.push(value)
  }
  addDirection(v: V3, value = 0) {
    this.add(Math.atan2(v[2], v[0]), Math.asin(Math.max(-1, Math.min(1, v[1]))), value)
  }
  end(tag = 0) {
    const first = this.starts[this.starts.length - 1]
    if (this.values.length - first < 2) {
      this.points.length = first * 2
      this.values.length = first
      return
    }
    this.starts.push(this.values.length)
    this.tags.push(tag)
  }
  append(lines: Polylines) {
    const offset = this.values.length
    for (let i = 0; i < lines.values.length; i++) this.add(lines.points[i * 2], lines.points[i * 2 + 1], lines.values[i])
    for (let i = 1; i < lines.starts.length; i++) {
      this.starts.push(offset + lines.starts[i])
      this.tags.push(lines.tags[i - 1])
    }
  }
  build(): Polylines {
    return {
      points: Float32Array.from(this.points),
      values: Float32Array.from(this.values),
      starts: Uint32Array.from(this.starts),
      tags: Float32Array.from(this.tags),
    }
  }
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const direction = (lon: number, lat: number): V3 => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
const lonOf = (x: number, width: number) => ((x + 0.5) / width - 0.5) * TAU
const latOf = (y: number, height: number) => ((y + 0.5) / height - 0.5) * Math.PI

function blur(source: BlueprintGrid, passes: number): BlueprintGrid {
  const { width: w, height: h } = source
  let a = Float32Array.from(source.data)
  const b = new Float32Array(a.length)
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let sum = 0,
          n = 0
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -1; dx <= 1; dx++) {
            sum += a[yy * w + ((x + dx + w) % w)]
            n++
          }
        }
        b[y * w + x] = sum / n
      }
    a = b.slice()
  }
  return { width: w, height: h, channels: 1, data: a }
}
function merge(parts: Polylines[]) {
  const all = new LineSet()
  parts.forEach(part => all.append(part))
  return all.build()
}

/** Hatching: small circles about `pole` every `spacing` radians, kept where `inside` holds. */
function hatch(out: LineSet, pole: V3, spacing: number, inside: (v: V3) => boolean, dash = 0) {
  const p = norm(pole)
  const u = norm(cross(p, Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
    v = cross(p, u)
  for (let a = -Math.PI / 2 + spacing / 2; a < Math.PI / 2; a += spacing) {
    const r = Math.cos(a),
      z = Math.sin(a)
    const steps = Math.max(8, Math.ceil((TAU * r) / 0.006))
    let open = false,
      run = 0
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * TAU
      const q: V3 = [
        p[0] * z + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r,
        p[1] * z + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r,
        p[2] * z + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r,
      ]
      let keep = inside(q)
      if (dash && keep) keep = Math.floor(run / dash) % 2 === 0
      run++
      if (keep) {
        out.addDirection(q)
        open = true
      } else if (open) {
        out.end()
        open = false
      }
    }
    if (open) out.end()
  }
}

/** Evenly spaced streamlines on the sphere: Fibonacci seeds, an occupancy grid, midpoint steps. */
function streamlines(field: (w: V3) => V3, separation: number, maxSteps: number, step: number, seeds = 900) {
  const out = new LineSet()
  const GW = Math.ceil(TAU / separation) * 2,
    GH = Math.ceil(Math.PI / separation) * 2
  const occupied = new Uint8Array(GW * GH)
  const cell = (v: V3) => {
    const lat = Math.asin(Math.max(-1, Math.min(1, v[1]))),
      lon = Math.atan2(v[2], v[0])
    const y = Math.max(0, Math.min(GH - 1, Math.floor((lat / Math.PI + 0.5) * GH)))
    const cw = Math.max(1, Math.round(GW * Math.cos(lat)))
    return y * GW + Math.floor(((lon / TAU + 0.5) * cw + cw) % cw)
  }
  for (let i = 0; i < seeds; i++) {
    const y = 1 - ((i + 0.5) / seeds) * 2,
      r = Math.sqrt(1 - y * y),
      t = i * 2.399963229728653
    const start: V3 = [r * Math.cos(t), y, r * Math.sin(t)]
    if (occupied[cell(start)] || Math.abs(y) > 0.975) continue
    const trace = (sign: number) => {
      const points: V3[] = []
      const mine = new Set<number>([cell(start)])
      let p = start
      for (let s = 0; s < maxSteps; s++) {
        const v = field(p)
        const speed = Math.hypot(v[0], v[1], v[2])
        if (speed < 1e-4) break
        const k = (sign * step) / speed
        const mid = norm([p[0] + v[0] * k * 0.5, p[1] + v[1] * k * 0.5, p[2] + v[2] * k * 0.5])
        const v2 = field(mid)
        const s2 = Math.hypot(v2[0], v2[1], v2[2]) || 1
        p = norm([p[0] + (v2[0] / s2) * sign * step, p[1] + (v2[1] / s2) * sign * step, p[2] + (v2[2] / s2) * sign * step])
        if (Math.abs(p[1]) > 0.98) break
        const c = cell(p)
        if (occupied[c] && !mine.has(c)) break
        mine.add(c)
        points.push(p)
      }
      return points
    }
    const line = [...trace(-1).reverse(), start, ...trace(1)]
    if (line.length < 10) continue
    line.forEach((p, k) => {
      occupied[cell(p)] = 1
      out.addDirection(p, k / (line.length - 1))
    })
    out.end()
  }
  return out.build()
}

/** A wind grid (east, north per texel) as a tangent vector field on the sphere. */
function windField(wind: BlueprintGrid) {
  return (w: V3): V3 => {
    const east = sampleGrid(wind, w, 0),
      north = sampleGrid(wind, w, 1)
    const lon = Math.atan2(w[2], w[0]),
      lat = Math.asin(Math.max(-1, Math.min(1, w[1])))
    const e: V3 = [-Math.sin(lon), 0, Math.cos(lon)],
      n: V3 = [-Math.sin(lat) * Math.cos(lon), Math.cos(lat), -Math.sin(lat) * Math.sin(lon)]
    return [e[0] * east + n[0] * north, e[1] * east + n[1] * north, e[2] * east + n[2] * north]
  }
}

/** Log-spiral arms around a storm centre; values 0 at the rim, 1 at the eye. */
function spiral(out: LineSet, centre: V3, radius: number, turns: number, arms: number, sense: number, squash: number, tag: number) {
  const c = norm(centre)
  const east = norm(cross([0, 1, 0], c)),
    north = cross(c, east)
  for (let a = 0; a < arms; a++) {
    const phase = (a / arms) * TAU
    for (let s = 0; s <= 90; s++) {
      const t = s / 90
      const r = radius * (1 - t) ** 1.25 + radius * 0.06
      const angle = phase + sense * t * turns * TAU
      const x = Math.cos(angle) * r,
        y = Math.sin(angle) * r * squash
      out.addDirection(norm([c[0] + east[0] * x + north[0] * y, c[1] + east[1] * x + north[1] * y, c[2] + east[2] * x + north[2] * y]), t)
    }
    out.end(tag)
  }
}
function ellipse(out: LineSet, centre: V3, r: number, squash: number, tag: number) {
  const c = norm(centre)
  const east = norm(cross([0, 1, 0], c)),
    north = cross(c, east)
  for (let s = 0; s <= 72; s++) {
    const t = (s / 72) * TAU
    const x = Math.cos(t) * r,
      y = Math.sin(t) * r * squash
    out.addDirection(
      norm([c[0] + east[0] * x + north[0] * y, c[1] + east[1] * x + north[1] * y, c[2] + east[2] * x + north[2] * y]),
      t / TAU,
    )
  }
  out.end(tag)
}

/* --------------------------------------------------------------- solid --- */

const HATCH: Record<string, { pole: V3; spacing: number; dash?: number; cross?: V3 }> = {
  desert: { pole: [0, 1, 0], spacing: 0.05, dash: 2 },
  grass: { pole: [0, 1, 0], spacing: 0.034, dash: 4 },
  forest: { pole: [0.7, 0.7, 0], spacing: 0.026 },
  jungle: { pole: [0.7, 0.7, 0], spacing: 0.024, cross: [-0.7, 0.7, 0] },
  tundra: { pole: [0, 1, 0], spacing: 0.045, dash: 7 },
  rock: { pole: [-0.6, 0.8, 0.2], spacing: 0.03 },
  snow: { pole: [0, 1, 0], spacing: 0.09, dash: 12 },
  seaice: { pole: [0, 1, 0], spacing: 0.06, dash: 10 },
}

function solidArt(b: SolidBlueprint): SolidArt {
  const sea = b.seaLevel,
    height = b.height
  const W = height.width,
    H = height.height
  // Height isolines at fixed fractions of the land's span, and depth below the sea.
  const smooth = blur(height, 2)
  const contours = merge(
    [0.1, 0.2, 0.32, 0.46, 0.62, 0.8].map((a, k) => traceContours(smooth, sea + a * (1 - sea), { tag: k + 1, minPoints: 16 })),
  )
  const bathymetry = merge([0.03, 0.1, 0.2].map((d, k) => traceContours(smooth, sea - d, { tag: k + 1, minPoints: 10 })))
  const isotherms = merge(
    [0.2, 0.4, 0.6, 0.8].map((t, k) => traceContours(blur(b.climate.temperature, 2), t, { tag: k + 1, minPoints: 8 })),
  )

  // Dominant biome per climate texel; the fine height decides where land ends.
  const { biomes, seaIce } = b.climate
  const CW = biomes.width,
    CH = biomes.height
  const dominant = new Int8Array(CW * CH)
  for (let i = 0; i < CW * CH; i++) {
    let best = 0,
      index = -1
    for (let k = 0; k < BIOMES.length; k++)
      if (biomes.data[i * BIOMES.length + k] > best) {
        best = biomes.data[i * BIOMES.length + k]
        index = k
      }
    dominant[i] = index >= 0 ? index : seaIce.data[i] ? 7 : -1
  }
  const classAt = (v: V3) => {
    const lon = Math.atan2(v[2], v[0]),
      lat = Math.asin(Math.max(-1, Math.min(1, v[1])))
    const x = Math.floor(((lon / TAU + 0.5) * CW + CW) % CW),
      y = Math.max(0, Math.min(CH - 1, Math.floor((lat / Math.PI + 0.5) * CH)))
    const c = dominant[y * CW + x]
    const land = sampleGrid(height, v) > sea
    return land ? (c === 7 ? -1 : c) : c === 7 ? 7 : -1
  }
  const hatches: Record<string, Polylines> = {}
  ;[...BIOMES, 'seaice'].forEach((name, k) => {
    const spec = HATCH[name],
      lines = new LineSet()
    hatch(lines, spec.pole, spec.spacing, v => classAt(v) === k, spec.dash ?? 0)
    if (spec.cross) hatch(lines, spec.cross, spec.spacing, v => classAt(v) === k)
    hatches[name] = lines.build()
  })
  // Region outlines for flat sheets, where hatching at a slant turns to mud.
  const regions = new LineSet()
  for (let k = 0; k < BIOMES.length; k++) {
    const mask: BlueprintGrid = { width: CW, height: CH, channels: 1, data: new Float32Array(CW * CH) }
    for (let i = 0; i < CW * CH; i++) mask.data[i] = dominant[i] === k ? 1 : 0
    regions.append(traceContours(blur(mask, 1), 0.5, { tag: k, minPoints: 8 }))
  }

  // Distance from the shore over the sea (two chamfer passes), for waterlines.
  const distance = new Float32Array(W * H).fill(1e9)
  for (let i = 0; i < distance.length; i++) if (height.data[i] > sea) distance[i] = 0
  const cell = Math.PI / H
  const relax = (i: number, j: number, d: number) => {
    if (distance[j] + d < distance[i]) distance[i] = distance[j] + d
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      const c = Math.max(0.05, Math.cos(latOf(y, H)))
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        relax(i, y * W + ((x - 1 + W) % W), cell * c)
        if (y > 0) {
          relax(i, i - W, cell)
          relax(i, (y - 1) * W + ((x - 1 + W) % W), cell * Math.hypot(1, c))
          relax(i, (y - 1) * W + ((x + 1) % W), cell * Math.hypot(1, c))
        }
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      const c = Math.max(0.05, Math.cos(latOf(y, H)))
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x
        relax(i, y * W + ((x + 1) % W), cell * c)
        if (y < H - 1) {
          relax(i, i + W, cell)
          relax(i, (y + 1) * W + ((x + 1) % W), cell * Math.hypot(1, c))
          relax(i, (y + 1) * W + ((x - 1 + W) % W), cell * Math.hypot(1, c))
        }
      }
    }
  }
  const shoreDistance = blur({ width: W, height: H, channels: 1, data: distance }, 2)
  const waterlines = merge([0.018, 0.04, 0.07, 0.11].map((d, k) => traceContours(shoreDistance, d, { tag: k + 1, minPoints: 10 })))

  // Summits and slope strokes from the smoothed height.
  const peaks: number[] = []
  const altitude = (e: number) => Math.max(0, (e - sea) / (1 - sea))
  const s1 = blur(height, 1)
  for (let y = 3; y < H - 3; y++)
    for (let x = 0; x < W; x++) {
      const e = s1.data[y * W + x]
      if (altitude(e) < 0.26) continue
      let top = true
      for (let dy = -3; dy <= 3 && top; dy++)
        for (let dx = -3; dx <= 3 && top; dx++) if ((dx || dy) && s1.data[(y + dy) * W + ((x + dx + W) % W)] > e) top = false
      if (top) peaks.push(lonOf(x, W), latOf(y, H), altitude(e))
    }
  const hachures: number[] = []
  let jitter = (b.seed ^ 0x9e3779b9) >>> 0
  const random = () => (jitter = (jitter * 1664525 + 1013904223) >>> 0) / 4294967296
  for (let y = 4; y < H - 4; y += 2) {
    const lat = latOf(y, H),
      c = Math.cos(lat)
    const stride = Math.max(2, Math.round(2 / Math.max(0.2, c)))
    for (let x = 0; x < W; x += stride) {
      const jx = (x + Math.floor(random() * stride)) % W,
        jy = y + (random() > 0.5 ? 1 : 0)
      const i = jy * W + jx
      if (s1.data[i] <= sea + 0.004) continue
      const east = (s1.data[jy * W + ((jx + 1) % W)] - s1.data[jy * W + ((jx - 1 + W) % W)]) / (2 * cell * Math.max(0.2, c))
      const north = (s1.data[(jy + 1) * W + jx] - s1.data[(jy - 1) * W + jx]) / (2 * cell)
      const slope = Math.hypot(east, north)
      if (slope < 0.35) continue
      hachures.push(lonOf(jx, W), latOf(jy, H), east / slope, north / slope, slope)
    }
  }

  const wind = streamlines(windField(b.weather.wind), 0.075, 70, 0.018)
  const storms = new LineSet()
  b.weather.storms.forEach((s, i) => {
    const r = s.radius * (s.kind === 'cyclone' ? 1.1 : 0.8)
    spiral(storms, [...s.centre], r, s.kind === 'cyclone' ? 1.4 : 0.9, s.kind === 'cyclone' ? 3 : 2, -s.turn, 1, i)
  })
  let rivers = 0
  const r = b.drainage.rivers
  for (let i = 0; i < r.starts.length - 1; i++) if (r.starts[i + 1] - r.starts[i] > 3 && r.values[r.starts[i + 1] - 1] >= 0.16) rivers++
  return {
    body: 'solid',
    contours,
    bathymetry,
    isotherms,
    hatches,
    regions: regions.build(),
    waterlines,
    peaks: Float32Array.from(peaks),
    hachures: Float32Array.from(hachures),
    wind,
    storms: storms.build(),
    rivers,
  }
}

/* ----------------------------------------------------------------- gas --- */

function gasArt(b: GasBlueprint): GasArt {
  const sorted = Float32Array.from(b.brightness.data).sort()
  const quantile = (f: number) => sorted[Math.floor(sorted.length * f)]
  const soft = blur(b.brightness, 1)
  const bandEdges = merge([0.2, 0.4, 0.6, 0.8].map((f, k) => traceContours(soft, quantile(f), { tag: k + 1, minPoints: 12 })))
  const belts = new LineSet()
  for (const jet of b.jets.slice(1)) {
    if (Math.abs(jet.south) > 1.35) continue
    for (let s = 0; s <= 180; s++) belts.add(-Math.PI + (s / 180) * TAU, jet.south, jet.direction)
    belts.end(jet.direction)
  }
  const flow = streamlines(windField(b.wind), 0.06, 110, 0.016)
  const storms = new LineSet()
  b.storms.forEach((s, i) => {
    const east = s.size?.east ?? s.radius,
      north = s.size?.north ?? s.radius
    spiral(storms, [...s.centre], east, Math.min(2.2, s.strength / 4), i === 0 ? 4 : 2, s.turn, north / east, i)
    ellipse(storms, [...s.centre], east * 1.25, north / east, 100 + i)
  })
  return { body: 'gas', bandEdges, belts: belts.build(), flow, storms: storms.build() }
}

export function createArt(blueprint: Blueprint): Art {
  return blueprint.body === 'solid' ? solidArt(blueprint) : gasArt(blueprint)
}

export { direction, lonOf, latOf }
