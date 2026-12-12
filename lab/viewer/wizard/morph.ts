import { BIOMES, type BlueprintMoon, type BlueprintRing } from 'planetory'
import { HATCH, hatchSamples } from './art.js'
import {
  bandField,
  BIOME_COUNT,
  CLOUD_N,
  COAST_H,
  COAST_W,
  GRID_H,
  GRID_W,
  type CloudField,
  type Fields,
  type GasFields,
  type GasRecipe,
  type SolidFields,
} from './fields.js'
import type { Lines, Pose } from './draw.js'

/*
 * Morphs between two worlds. Where both worlds have the same kind of field,
 * the fields are blended texel by texel and every isoline is traced again on
 * each frame (coast, contours, depth lines, isotherms, biome hatching, band
 * edges, plate outlines), so a shore really moves and continents flow into
 * new ones. The settled drawing is traced by the same code from the same
 * fields (the worker runs it), so a morph's last frame is the final drawing.
 * Pose, sun, air, moons, rings and cloud cover move as numbers.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2
const EMPTY = new Float32Array(0)

export type MorphLines = Lines

/* --------------------------------------------------------------- lines --- */

class LineBuffer {
  xyz = new Float32Array(3 * 8192)
  n = 0
  values = new Float32Array(8192)
  starts: number[] = [0]
  tags: number[] = []
  private first = 0
  vertex(x: number, y: number, z: number, value = 0) {
    if (this.n * 3 + 3 > this.xyz.length) {
      const grown = new Float32Array(this.xyz.length * 2)
      grown.set(this.xyz)
      this.xyz = grown
      const values = new Float32Array(this.values.length * 2)
      values.set(this.values)
      this.values = values
    }
    this.xyz[this.n * 3] = x
    this.xyz[this.n * 3 + 1] = y
    this.xyz[this.n * 3 + 2] = z
    this.values[this.n] = value
    this.n++
  }
  end(tag: number) {
    if (this.n - this.first < 2) this.n = this.first
    else {
      this.starts.push(this.n)
      this.tags.push(tag)
    }
    this.first = this.n
  }
  build(): MorphLines {
    const count = this.starts.length - 1
    return {
      points: EMPTY,
      values: this.values.slice(0, this.n),
      starts: Uint32Array.from(this.starts),
      tags: Float32Array.from(this.tags),
      xyz: this.xyz.slice(0, this.n * 3),
      count,
    }
  }
}

/**
 * Marching squares with chained output on a w x h equirectangular grid whose
 * values sit at texel centres; longitude wraps. Buffers are reused between
 * frames, so a trace allocates only its output.
 */
class Tracer {
  private segA: Int32Array
  private segB: Int32Array
  private used: Uint8Array
  private slot0: Int32Array
  private slot1: Int32Array
  private stamp: Int32Array
  private px: Float32Array
  private py: Float32Array
  private pz: Float32Array
  private chain: Int32Array
  private gen = 0
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    const edges = w * h * 2
    this.segA = new Int32Array(edges)
    this.segB = new Int32Array(edges)
    this.used = new Uint8Array(edges)
    this.slot0 = new Int32Array(edges)
    this.slot1 = new Int32Array(edges)
    this.stamp = new Int32Array(edges)
    this.px = new Float32Array(edges)
    this.py = new Float32Array(edges)
    this.pz = new Float32Array(edges)
    this.chain = new Int32Array(edges + 2)
  }
  trace(f: Float32Array, level: number, tag: number, out: LineBuffer, minPoints = 4, value?: (x: number, y: number, z: number) => number) {
    const { w, h, segA, segB, slot0, slot1, stamp, px, py, pz } = this
    const gen = ++this.gen
    let n = 0
    const position = (e: number) => {
      const index = e >> 1,
        x = index % w,
        y = (index - x) / w
      const vertical = e & 1
      const a = f[index] - level,
        b = vertical ? f[index + w] - level : f[y * w + (x + 1 === w ? 0 : x + 1)] - level
      const t = a / (a - b)
      const lon = (((vertical ? x : x + t) + 0.5) / w - 0.5) * TAU,
        lat = (((vertical ? y + t : y) + 0.5) / h - 0.5) * Math.PI
      const c = Math.cos(lat)
      px[e] = c * Math.cos(lon)
      py[e] = Math.sin(lat)
      pz[e] = c * Math.sin(lon)
    }
    const link = (e: number, s: number) => {
      if (stamp[e] !== gen) {
        stamp[e] = gen
        slot0[e] = s
        slot1[e] = -1
        position(e)
      } else slot1[e] = s
    }
    const seg = (p: number, q: number) => {
      segA[n] = p
      segB[n] = q
      link(p, n)
      link(q, n)
      n++
    }
    for (let y = 0; y < h - 1; y++) {
      const row = y * w,
        below = row + w
      for (let x = 0; x < w; x++) {
        const x1 = x + 1 === w ? 0 : x + 1
        const a = f[row + x] - level,
          b = f[row + x1] - level,
          c = f[below + x1] - level,
          d = f[below + x] - level
        const code = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0)
        if (code === 0 || code === 15) continue
        const top = (row + x) * 2,
          right = (row + x1) * 2 + 1,
          bottom = (below + x) * 2,
          left = (row + x) * 2 + 1
        switch (code) {
          case 1:
          case 14:
            seg(left, top)
            break
          case 2:
          case 13:
            seg(top, right)
            break
          case 3:
          case 12:
            seg(left, right)
            break
          case 4:
          case 11:
            seg(right, bottom)
            break
          case 6:
          case 9:
            seg(top, bottom)
            break
          case 7:
          case 8:
            seg(left, bottom)
            break
          default:
            if ((code === 5) === (a + b + c + d) / 4 > 0) {
              seg(left, bottom)
              seg(top, right)
            } else {
              seg(left, top)
              seg(right, bottom)
            }
        }
      }
    }
    const used = this.used,
      chain = this.chain
    used.fill(0, 0, n)
    const walk = (start: number, key: number, into: number) => {
      let previous = start,
        k = into
      for (;;) {
        const next = slot0[key] !== previous ? slot0[key] : slot1[key]
        if (next < 0 || used[next]) return k
        used[next] = 1
        key = segA[next] === key ? segB[next] : segA[next]
        chain[k++] = key
        previous = next
      }
    }
    for (let s = 0; s < n; s++) {
      if (used[s]) continue
      used[s] = 1
      // Away from A into chain[0, back), away from B into chain[back, end); emitted as reversed-back, A, B, forward.
      const back = walk(s, segA[s], 0)
      const end = walk(s, segB[s], back)
      if (end + 2 < minPoints) continue
      const emit = (e: number) => out.vertex(px[e], py[e], pz[e], value ? value(px[e], py[e], pz[e]) : 0)
      for (let i = back - 1; i >= 0; i--) emit(chain[i])
      emit(segA[s])
      emit(segB[s])
      for (let i = back; i < end; i++) emit(chain[i])
      out.end(tag)
    }
  }
}

/* -------------------------------------------------------------- fields --- */

/** Exact at both ends: t = 0 gives a and t = 1 gives b, bit for bit, so a morph ends on the settled drawing. */
export const lerp = (a: number, b: number, t: number) => (t <= 0 ? a : t >= 1 ? b : a * (1 - t) + b * t)
function mix(out: Float32Array, a: Float32Array, b: Float32Array, t: number) {
  if (t <= 0) out.set(a)
  else if (t >= 1) out.set(b)
  else for (let i = 0; i < out.length; i++) out[i] = a[i] * (1 - t) + b[i] * t
  return out
}

/** Which traced lines a frame draws. `plates` blends plate regions, which only means something between worlds of one seed. */
export type Needs = { coast: boolean; relief: boolean; climate: boolean; bands: boolean; plates: boolean; clouds: boolean }
export const ALL_NEEDS: Needs = { coast: true, relief: true, climate: true, bands: true, plates: true, clouds: true }

/** Two fields of the same body blended into reused buffers. */
export class Blender {
  private solid: SolidFields = {
    body: 'solid',
    span: 0,
    coast: new Float32Array(COAST_W * COAST_H),
    relief: new Float32Array(GRID_W * GRID_H),
    temperature: new Float32Array(GRID_W * GRID_H),
    biomes: new Float32Array(GRID_W * GRID_H * BIOME_COUNT),
    seaIce: new Float32Array(GRID_W * GRID_H),
    plates: {
      count: 0,
      masks: new Float32Array(0),
      centre: new Float32Array(0),
      spin: new Float32Array(0),
      continental: new Float32Array(0),
    },
  }
  private cloud: CloudField = {
    potential: new Float32Array(CLOUD_N),
    dir: new Float32Array(CLOUD_N * 3),
    quantiles: new Float32Array(101),
  }
  private recipe?: GasRecipe
  private gas: GasFields = { body: 'gas', brightness: new Float32Array(COAST_W * COAST_H), levels: [0, 0, 0, 0] }
  blend(a: Fields, b: Fields, t: number, needs: Needs): Fields | undefined {
    if (a.body !== b.body) return undefined
    if (a.body === 'star') return a
    if (a.body === 'solid' && b.body === 'solid') {
      const o = this.solid
      o.span = lerp(a.span, b.span, t)
      // Hatching decides land on the fine grid, so climate needs the coast field too.
      if (needs.coast || needs.climate) mix(o.coast, a.coast, b.coast, t)
      if (needs.relief) mix(o.relief, a.relief, b.relief, t)
      if (needs.climate) {
        mix(o.temperature, a.temperature, b.temperature, t)
        mix(o.biomes, a.biomes, b.biomes, t)
        mix(o.seaIce, a.seaIce, b.seaIce, t)
      }
      if (needs.plates) {
        // Plates keep their seeded identity across counts: a plate only one side has grows in or shrinks away.
        const size = GRID_W * GRID_H,
          count = Math.max(a.plates.count, b.plates.count)
        const P = o.plates
        if (P.masks.length < count * size) P.masks = new Float32Array(count * size)
        if (P.centre.length < count * 3) {
          P.centre = new Float32Array(count * 3)
          P.spin = new Float32Array(count * 3)
          P.continental = new Float32Array(count)
        }
        P.count = count
        for (let p = 0; p < count; p++) {
          const out = P.masks.subarray(p * size, (p + 1) * size)
          const inA = p < a.plates.count,
            inB = p < b.plates.count
          const x = inA ? a.plates.masks.subarray(p * size, (p + 1) * size) : undefined,
            y = inB ? b.plates.masks.subarray(p * size, (p + 1) * size) : undefined
          if (x && y) mix(out, x, y, t)
          else if (x) for (let i = 0; i < size; i++) out[i] = x[i] * (1 - t)
          else if (y) for (let i = 0; i < size; i++) out[i] = y[i] * t
          // A plate's numbers come from whichever side has it, blended where both do.
          const from = inA ? a.plates : b.plates,
            to = inB ? b.plates : a.plates
          for (let k = 0; k < 3; k++) {
            P.centre[p * 3 + k] = lerp(from.centre[p * 3 + k], to.centre[p * 3 + k], t)
            P.spin[p * 3 + k] = lerp(from.spin[p * 3 + k], to.spin[p * 3 + k], t)
          }
          P.continental[p] = lerp(from.continental[p], to.continental[p], t)
        }
      }
      if (needs.clouds) o.clouds = this.clouds(a.clouds, b.clouds, t)
      return o
    }
    const o = this.gas,
      ga = a as GasFields,
      gb = b as GasFields
    o.levels = ga.levels.map((v, k) => lerp(v, gb.levels[k], t))
    const ra = ga.recipe,
      rb = gb.recipe
    if (ra && rb && t > 0 && t < 1) {
      // Illustrated bands: blend the recipe and draw it again, so the stripes move instead of crossfading.
      const r = (this.recipe ??= {
        phase: new Float32Array(ra.phase.length),
        shade: new Float32Array(ra.shade.length),
        bands: 0,
        contrast: 0,
      })
      mix(r.phase, ra.phase, rb.phase, t)
      mix(r.shade, ra.shade, rb.shade, t)
      r.bands = lerp(ra.bands, rb.bands, t)
      r.contrast = lerp(ra.contrast, rb.contrast, t)
      bandField(r, o.brightness)
      o.recipe = r
      return o
    }
    mix(o.brightness, ga.brightness, gb.brightness, t)
    o.recipe = t >= 1 ? rb : t <= 0 ? ra : undefined
    return o
  }
  /** Clouds point by point; the quantiles are the target's (the level is blended by the caller). */
  clouds(a: CloudField | undefined, b: CloudField | undefined, t: number): CloudField | undefined {
    if (!a || !b) return t < 1 ? (a ?? b) : (b ?? a)
    const o = this.cloud
    mix(o.potential, a.potential, b.potential, t)
    if (t > 0 && t < 1) {
      // Both potentials have unit spread; their blend is rescaled to it, so cloud does not thin mid-way.
      let m = 0,
        q = 0
      for (const v of o.potential) m += v
      m /= o.potential.length
      for (const v of o.potential) q += (v - m) ** 2
      const k = 1 / (Math.sqrt(q / o.potential.length) || 1)
      for (let i = 0; i < o.potential.length; i++) o.potential[i] = (o.potential[i] - m) * k
    }
    mix(o.dir, a.dir, b.dir, t)
    o.quantiles = b.quantiles
    return o
  }
}

/** A standalone copy of a blend, to start the next morph from where this one is. */
export function snapshot(a: Fields, b: Fields | undefined, t: number): Fields {
  if (!b || a.body !== b.body) return !b || t < 0.5 ? a : b
  return copyFields(new Blender().blend(a, b, t, ALL_NEEDS)!)
}
/** A standalone copy of fields that may sit in a blender's reused buffers. */
export function copyFields(f: Fields): Fields {
  if (f.body === 'star') return f
  if (f.body === 'gas')
    return {
      body: 'gas',
      brightness: f.brightness.slice(),
      levels: [...f.levels],
      recipe: f.recipe && { ...f.recipe, phase: f.recipe.phase.slice(), shade: f.recipe.shade.slice() },
    }
  return {
    body: 'solid',
    span: f.span,
    coast: f.coast.slice(),
    relief: f.relief.slice(),
    temperature: f.temperature.slice(),
    biomes: f.biomes.slice(),
    seaIce: f.seaIce.slice(),
    plates: {
      count: f.plates.count,
      masks: f.plates.masks.slice(0, f.plates.count * GRID_W * GRID_H),
      centre: f.plates.centre.slice(0, f.plates.count * 3),
      spin: f.plates.spin.slice(0, f.plates.count * 3),
      continental: f.plates.continental.slice(0, f.plates.count),
    },
    clouds: f.clouds && { potential: f.clouds.potential.slice(), dir: f.clouds.dir.slice(), quantiles: f.clouds.quantiles },
  }
}

/* ------------------------------------------------------------ hatching --- */

type Pattern = { xyz: Float32Array; cell: Int32Array; fine: Int32Array; start: Uint8Array; n: number }
const HATCH_NAMES = [...BIOMES, 'seaice', 'ice'] as const
let patterns: Record<string, Pattern[]> | undefined
/** Every biome's hatching over the whole sphere, sampled exactly as the line art samples it, with each sample's climate texel. */
function hatchPatterns() {
  if (patterns) return patterns
  patterns = {}
  for (const name of HATCH_NAMES) {
    const spec = HATCH[name]
    const list: Pattern[] = []
    for (const [pole, dash] of [[spec.pole, spec.dash ?? 0], ...(spec.cross ? [[spec.cross, 0]] : [])] as [V3, number][]) {
      const xyz: number[] = [],
        cell: number[] = [],
        fine: number[] = [],
        start: number[] = []
      hatchSamples(pole, spec.spacing, dash, (q, first) => {
        const lon = Math.atan2(q[2], q[0]),
          lat = Math.asin(Math.max(-1, Math.min(1, q[1])))
        const x = Math.floor(((lon / TAU + 0.5) * GRID_W + GRID_W) % GRID_W),
          y = Math.max(0, Math.min(GRID_H - 1, Math.floor((lat / Math.PI + 0.5) * GRID_H)))
        // The land test uses the fine grid at the nearest texel centre, as the coast is traced there.
        const fx = Math.floor(((lon / TAU + 0.5) * COAST_W + COAST_W) % COAST_W),
          fy = Math.max(0, Math.min(COAST_H - 1, Math.floor((lat / Math.PI + 0.5) * COAST_H)))
        xyz.push(q[0], q[1], q[2])
        cell.push(y * GRID_W + x)
        fine.push(fy * COAST_W + fx)
        start.push(first ? 1 : 0)
      })
      list.push({
        xyz: Float32Array.from(xyz),
        cell: Int32Array.from(cell),
        fine: Int32Array.from(fine),
        start: Uint8Array.from(start),
        n: cell.length,
      })
    }
    patterns[name] = list
  }
  return patterns
}
const idle = (f: () => void) =>
  ((globalThis as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((g: () => void) => setTimeout(g, 200)))(f)
/** Build the hatch patterns while nothing else runs, so the first climate morph does not wait for them. */
export function warmHatching() {
  idle(() => hatchPatterns())
}
/**
 * Blend and trace these fields once while nothing else runs, so the first
 * click's frame runs compiled code instead of paying for its first use
 * (about 20 ms otherwise). `busy` skips it when a morph has started.
 */
export function warmMorph(morpher: Morpher, fields: Fields, busy: () => boolean) {
  idle(() => {
    if (busy()) return
    const blended = morpher.blender.blend(fields, fields, 0.5, ALL_NEEDS)
    if (blended) morpher.trace(blended, ALL_NEEDS)
  })
}

/** The dominant biome of each climate texel (-1 where no biome has weight), and frozen sea as 7. */
function classes(f: SolidFields, land: Int8Array, sea: Int8Array) {
  for (let i = 0; i < GRID_W * GRID_H; i++) {
    let best = 0,
      index = -1
    for (let k = 0; k < BIOME_COUNT; k++) {
      const v = f.biomes[i * BIOME_COUNT + k]
      if (v > best) {
        best = v
        index = k
      }
    }
    land[i] = index
    sea[i] = f.seaIce[i] > 0.5 ? 7 : -1
  }
}

/* --------------------------------------------------------------- frame --- */

const CONTOURS = [0.1, 0.2, 0.32, 0.46, 0.62, 0.8]
const DEPTHS = [0.03, 0.1, 0.2]
const ISOTHERMS = [0.2, 0.4, 0.6, 0.8]

export type TracedLines = {
  coast?: MorphLines
  contours?: MorphLines
  bathymetry?: MorphLines
  isotherms?: MorphLines
  bandEdges?: MorphLines
  plates?: MorphLines
  hatches?: Record<string, MorphLines>
}

/** Traces the lines of blended fields. One per wizard (and one per worker); its buffers are reused every frame. */
export class Morpher {
  readonly blender = new Blender()
  private fine = new Tracer(COAST_W, COAST_H)
  private coarse = new Tracer(GRID_W, GRID_H)
  private land = new Int8Array(GRID_W * GRID_H)
  private sea = new Int8Array(GRID_W * GRID_H)
  trace(f: Fields, needs: Needs): TracedLines {
    const out: TracedLines = {}
    if (f.body === 'star') return out
    if (f.body === 'gas') {
      if (needs.bands) {
        const b = new LineBuffer()
        f.levels.forEach((level, k) => this.fine.trace(f.brightness, level, k + 1, b, 12))
        out.bandEdges = b.build()
      }
      return out
    }
    if (needs.coast) {
      const b = new LineBuffer()
      this.fine.trace(f.coast, 0, 0, b, 6)
      out.coast = b.build()
    }
    if (needs.plates) out.plates = this.plates(f)
    if (needs.relief) {
      const c = new LineBuffer()
      CONTOURS.forEach((a, k) => this.coarse.trace(f.relief, a * f.span, k + 1, c, 8))
      out.contours = c.build()
      const d = new LineBuffer()
      DEPTHS.forEach((depth, k) => this.coarse.trace(f.relief, -depth, k + 1, d, 6))
      out.bathymetry = d.build()
    }
    if (needs.climate) {
      const t = new LineBuffer()
      ISOTHERMS.forEach((level, k) => this.coarse.trace(f.temperature, level, k + 1, t, 6))
      out.isotherms = t.build()
      classes(f, this.land, this.sea)
      const land = this.land,
        sea = this.sea,
        coast = f.coast
      const all = hatchPatterns()
      out.hatches = {}
      HATCH_NAMES.forEach((name, k) => {
        const b = new LineBuffer()
        // Glacier ice covers both snow (class 0) and frozen sea (7); its lines are tagged by direction.
        const ice = name === 'ice'
        all[name].forEach((p, tag) => {
          let open = false
          for (let i = 0; i < p.n; i++) {
            const c = coast[p.fine[i]] > 0 ? land[p.cell[i]] : sea[p.cell[i]]
            const inside = ice ? c === 0 || c === 7 : c === k
            if (open && (p.start[i] || !inside)) {
              b.end(tag)
              open = false
            }
            if (inside) {
              b.vertex(p.xyz[i * 3], p.xyz[i * 3 + 1], p.xyz[i * 3 + 2])
              open = true
            }
          }
          if (open) b.end(tag)
        })
        out.hatches![name] = b.build()
      })
    }
    return out
  }
  /**
   * Each plate's outline (its region's 0.5 line), tagged with the plate; the
   * value is the closing speed against the neighbour across the edge, as the
   * generator measures it (above 0 closing, below 0 parting).
   */
  private plates(f: SolidFields) {
    const b = new LineBuffer(),
      size = GRID_W * GRID_H,
      P = f.plates
    const texel = (x: number, y: number, z: number) => {
      const lon = Math.atan2(z, x),
        lat = Math.asin(Math.max(-1, Math.min(1, y)))
      const gx = Math.floor(((lon / TAU + 0.5) * GRID_W + GRID_W) % GRID_W),
        gy = Math.max(0, Math.min(GRID_H - 1, Math.floor((lat / Math.PI + 0.5) * GRID_H)))
      return gy * GRID_W + gx
    }
    for (let p = 0; p < P.count; p++) {
      const c = P.centre,
        s = P.spin
      const closing = (x: number, y: number, z: number) => {
        // The neighbour: the strongest other plate a little outside this one.
        const ox = x + (x - c[p * 3]) * 0.04,
          oy = y + (y - c[p * 3 + 1]) * 0.04,
          oz = z + (z - c[p * 3 + 2]) * 0.04
        const i = texel(ox, oy, oz)
        let q = -1,
          best = 0
        for (let k = 0; k < P.count; k++) {
          if (k === p) continue
          const v = P.masks[k * size + i]
          if (v > best) {
            best = v
            q = k
          }
        }
        if (q < 0) return 0
        const sx = s[p * 3] - s[q * 3],
          sy = s[p * 3 + 1] - s[q * 3 + 1],
          sz = s[p * 3 + 2] - s[q * 3 + 2]
        const vx = sy * z - sz * y,
          vy = sz * x - sx * z,
          vz = sx * y - sy * x
        let tx = c[q * 3] - c[p * 3],
          ty = c[q * 3 + 1] - c[p * 3 + 1],
          tz = c[q * 3 + 2] - c[p * 3 + 2]
        const along = tx * x + ty * y + tz * z
        tx -= x * along
        ty -= y * along
        tz -= z * along
        const tl = 1 / Math.max(1e-9, Math.hypot(tx, ty, tz))
        return Math.max(-1, Math.min(1, ((vx * tx + vy * ty + vz * tz) * tl) / 0.9))
      }
      this.coarse.trace(P.masks.subarray(p * size, (p + 1) * size), 0.5, p, b, 6, closing)
    }
    return b.build()
  }
}

/* ------------------------------------------------------- numbers moving --- */

const shortest = (a: number, b: number, t: number) => {
  let d = (b - a) % TAU
  if (d > Math.PI) d -= TAU
  if (d < -Math.PI) d += TAU
  return a + d * t
}
export function blendPose(a: Pose, b: Pose, t: number): Pose {
  if (t >= 1) return b
  if (t <= 0) return a
  const sun = [0, 1, 2].map(k => lerp(a.sun[k], b.sun[k], t))
  const l = Math.hypot(sun[0], sun[1], sun[2]) || 1
  return {
    axis: {
      tilt: lerp(a.axis.tilt, b.axis.tilt, t),
      longitude: shortest(a.axis.longitude, b.axis.longitude, t),
      spinPhase: shortest(a.axis.spinPhase, b.axis.spinPhase, t),
    },
    sun: sun.map(v => v / l),
  }
}

/** A moon or ring band on its way in or out: `appear` runs from 0 (absent) to 1. */
export type MorphMoon = BlueprintMoon & { appear?: number }
export type MorphRing = BlueprintRing & { appear?: number }
/** Moons and ring bands by index: shared ones slide to their new orbits, new ones grow in, lost ones shrink away. */
export function blendCompanions<T extends MorphMoon | MorphRing>(a: T[], b: T[], t: number, keys: (keyof T)[]): T[] {
  const out: T[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i],
      y = b[i]
    if (x && y) {
      const m = { ...y } as T
      for (const key of keys) (m[key] as number) = lerp(x[key] as number, y[key] as number, t)
      ;(m as MorphMoon).appear = lerp(x.appear ?? 1, 1, t)
      out.push(m)
    } else if (x) out.push({ ...x, appear: (x.appear ?? 1) * (1 - t) })
    else if (y) out.push({ ...y, appear: t })
  }
  return out.filter(m => (m.appear ?? 1) > 0.001)
}
export const MOON_KEYS: (keyof MorphMoon)[] = ['radius', 'orbit', 'phase', 'speed']
export const RING_KEYS: (keyof MorphRing)[] = ['inner', 'outer', 'opacity']

/* --------------------------------------------------------------- prints --- */

const prints = new WeakMap<object, number>()
/** A content print of an array or a set of lines: equal prints mean a change left them as they were. */
export function print(a: Lines | ArrayLike<number> | undefined): number {
  if (!a) return 0
  const key = a as object
  const cached = prints.get(key)
  if (cached !== undefined) return cached
  let h = 2166136261
  const add = (x: ArrayLike<number> | undefined) => {
    if (!x) return
    h = Math.imul(h ^ x.length, 16777619)
    for (let i = 0; i < x.length; i++) h = Math.imul(h ^ Math.round(x[i] * 1e6), 16777619)
  }
  if ('xyz' in a) {
    add(a.xyz)
    add(a.starts)
    add(a.tags)
    add(a.values)
  } else add(a)
  h >>>= 0
  prints.set(key, h)
  return h
}
