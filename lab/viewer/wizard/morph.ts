import { BIOMES, type BlueprintMoon, type BlueprintRing } from 'planetory'
import { HATCH, hatchSamples } from './art.js'
import { BIOME_COUNT, COAST_H, COAST_W, GRID_H, GRID_W, type Fields, type GasFields, type SolidFields } from './fields.js'
import type { Lines, Pose, Prepared } from './draw.js'
import type { LayerId } from './steps.js'

/*
 * Morphs between two worlds. Where both worlds have the same kind of field,
 * the fields are blended texel by texel and every isoline is traced again on
 * each frame (coast, contours, depth lines, isotherms, biome hatching, band
 * edges), so a shore really moves and continents flow into new ones. Lines
 * no field blend can honestly carry (plate edges, rivers, wind, storms) are
 * drawn back and drawn in again. Pose, sun, air, moons and rings move as
 * numbers.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2
const EMPTY = new Float32Array(0)

/** Lines traced during a morph: always drawn whole, optionally cross-faded with their settled twin. */
export type MorphLines = Lines & { whole: true; fade?: number; twin?: Lines }

/* --------------------------------------------------------------- lines --- */

class LineBuffer {
  xyz = new Float32Array(3 * 8192)
  n = 0
  starts: number[] = [0]
  tags: number[] = []
  private first = 0
  vertex(x: number, y: number, z: number) {
    if (this.n * 3 + 3 > this.xyz.length) {
      const grown = new Float32Array(this.xyz.length * 2)
      grown.set(this.xyz)
      this.xyz = grown
    }
    this.xyz[this.n * 3] = x
    this.xyz[this.n * 3 + 1] = y
    this.xyz[this.n * 3 + 2] = z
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
      values: new Float32Array(this.n),
      starts: Uint32Array.from(this.starts),
      tags: Float32Array.from(this.tags),
      xyz: this.xyz.slice(0, this.n * 3),
      count,
      whole: true,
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
  trace(f: Float32Array, level: number, tag: number, out: LineBuffer, minPoints = 4) {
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
      for (let i = back - 1; i >= 0; i--) out.vertex(px[chain[i]], py[chain[i]], pz[chain[i]])
      out.vertex(px[segA[s]], py[segA[s]], pz[segA[s]])
      out.vertex(px[segB[s]], py[segB[s]], pz[segB[s]])
      for (let i = back; i < end; i++) out.vertex(px[chain[i]], py[chain[i]], pz[chain[i]])
      out.end(tag)
    }
  }
}

/* -------------------------------------------------------------- fields --- */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
function mix(out: Float32Array, a: Float32Array, b: Float32Array, t: number) {
  if (t <= 0) out.set(a)
  else if (t >= 1) out.set(b)
  else for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t
  return out
}

/** Which traced lines a frame draws. `plates` blends plate regions, which only means something between worlds of one seed. */
export type Needs = { coast: boolean; relief: boolean; climate: boolean; bands: boolean; plates: boolean }
export const ALL_NEEDS: Needs = { coast: true, relief: true, climate: true, bands: true, plates: true }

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
    plates: { count: 0, masks: new Float32Array(0) },
  }
  private gas: GasFields = { body: 'gas', brightness: new Float32Array(GRID_W * GRID_H), levels: [0, 0, 0, 0] }
  blend(a: Fields, b: Fields, t: number, needs: Needs): Fields | undefined {
    if (a.body !== b.body) return undefined
    if (a.body === 'solid' && b.body === 'solid') {
      const o = this.solid
      o.span = lerp(a.span, b.span, t)
      if (needs.coast) mix(o.coast, a.coast, b.coast, t)
      if (needs.relief || needs.climate) mix(o.relief, a.relief, b.relief, t)
      if (needs.climate) {
        mix(o.temperature, a.temperature, b.temperature, t)
        mix(o.biomes, a.biomes, b.biomes, t)
        mix(o.seaIce, a.seaIce, b.seaIce, t)
      }
      if (needs.plates) {
        // Plates keep their seeded identity across counts: a plate only one side has grows in or shrinks away.
        const size = GRID_W * GRID_H,
          count = Math.max(a.plates.count, b.plates.count)
        if (o.plates.masks.length < count * size) o.plates.masks = new Float32Array(count * size)
        o.plates.count = count
        for (let p = 0; p < count; p++) {
          const out = o.plates.masks.subarray(p * size, (p + 1) * size)
          const x = p < a.plates.count ? a.plates.masks.subarray(p * size, (p + 1) * size) : undefined,
            y = p < b.plates.count ? b.plates.masks.subarray(p * size, (p + 1) * size) : undefined
          if (x && y) mix(out, x, y, t)
          else if (x) for (let i = 0; i < size; i++) out[i] = x[i] * (1 - t)
          else if (y) for (let i = 0; i < size; i++) out[i] = y[i] * t
        }
      }
      return o
    }
    const o = this.gas,
      ga = a as GasFields,
      gb = b as GasFields
    mix(o.brightness, ga.brightness, gb.brightness, t)
    o.levels = ga.levels.map((v, k) => lerp(v, gb.levels[k], t))
    return o
  }
}

/** A standalone copy of a blend, to start the next morph from where this one is. */
export function snapshot(a: Fields, b: Fields | undefined, t: number): Fields {
  if (!b || a.body !== b.body) return !b || t < 0.5 ? a : b
  return copyFields(new Blender().blend(a, b, t, ALL_NEEDS)!)
}
function copyFields(f: Fields): Fields {
  if (f.body === 'gas') return { body: 'gas', brightness: f.brightness.slice(), levels: [...f.levels] }
  return {
    body: 'solid',
    span: f.span,
    coast: f.coast.slice(),
    relief: f.relief.slice(),
    temperature: f.temperature.slice(),
    biomes: f.biomes.slice(),
    seaIce: f.seaIce.slice(),
    plates: { count: f.plates.count, masks: f.plates.masks.slice(0, f.plates.count * GRID_W * GRID_H) },
  }
}

/* ------------------------------------------------------------ hatching --- */

type Pattern = { xyz: Float32Array; cell: Int32Array; start: Uint8Array; n: number }
const HATCH_NAMES = [...BIOMES, 'seaice'] as const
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
        start: number[] = []
      hatchSamples(pole, spec.spacing, dash, (q, first) => {
        const lon = Math.atan2(q[2], q[0]),
          lat = Math.asin(Math.max(-1, Math.min(1, q[1])))
        const x = Math.floor(((lon / TAU + 0.5) * GRID_W + GRID_W) % GRID_W),
          y = Math.max(0, Math.min(GRID_H - 1, Math.floor((lat / Math.PI + 0.5) * GRID_H)))
        xyz.push(q[0], q[1], q[2])
        cell.push(y * GRID_W + x)
        start.push(first ? 1 : 0)
      })
      list.push({ xyz: Float32Array.from(xyz), cell: Int32Array.from(cell), start: Uint8Array.from(start), n: cell.length })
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

/** The class of each climate texel: a biome index, 7 for frozen sea, -1 for open sea or bare land. */
function classes(f: SolidFields, out: Int8Array) {
  for (let i = 0; i < GRID_W * GRID_H; i++) {
    if (f.relief[i] > 0) {
      let best = 0,
        index = -1
      for (let k = 0; k < BIOME_COUNT; k++) {
        const v = f.biomes[i * BIOME_COUNT + k]
        if (v > best) {
          best = v
          index = k
        }
      }
      out[i] = index
    } else out[i] = f.seaIce[i] > 0.5 ? 7 : -1
  }
  return out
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

/** Traces the lines of blended fields. One per wizard; its buffers are reused every frame. */
export class Morpher {
  readonly blender = new Blender()
  private fine = new Tracer(COAST_W, COAST_H)
  private coarse = new Tracer(GRID_W, GRID_H)
  private cls = new Int8Array(GRID_W * GRID_H)
  trace(f: Fields, needs: Needs): TracedLines {
    const out: TracedLines = {}
    if (f.body === 'gas') {
      if (needs.bands) {
        const b = new LineBuffer()
        f.levels.forEach((level, k) => this.coarse.trace(f.brightness, level, k + 1, b, 12))
        out.bandEdges = b.build()
      }
      return out
    }
    if (needs.coast) {
      const b = new LineBuffer()
      this.fine.trace(f.coast, 0, 0, b, 6)
      out.coast = b.build()
    }
    if (needs.plates) {
      const b = new LineBuffer(),
        size = GRID_W * GRID_H
      for (let p = 0; p < f.plates.count; p++) this.coarse.trace(f.plates.masks.subarray(p * size, (p + 1) * size), 0.5, p, b, 6)
      out.plates = b.build()
    }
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
      const cls = classes(f, this.cls)
      const all = hatchPatterns()
      out.hatches = {}
      HATCH_NAMES.forEach((name, k) => {
        const b = new LineBuffer()
        for (const p of all[name]) {
          let open = false
          for (let i = 0; i < p.n; i++) {
            const inside = cls[p.cell[i]] === k
            if (open && (p.start[i] || !inside)) {
              b.end(0)
              open = false
            }
            if (inside) {
              b.vertex(p.xyz[i * 3], p.xyz[i * 3 + 1], p.xyz[i * 3 + 2])
              open = true
            }
          }
          if (open) b.end(0)
        }
        out.hatches![name] = b.build()
      })
    }
    return out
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

/* --------------------------------------------------------- fingerprints --- */

function hashArray(h: number, a: ArrayLike<number> | undefined) {
  if (!a) return h
  h = Math.imul(h ^ a.length, 16777619)
  const step = Math.max(1, Math.floor(a.length / 2048))
  for (let i = 0; i < a.length; i += step) h = Math.imul(h ^ Math.round(a[i] * 1e5), 16777619)
  return h >>> 0
}
const prints = new WeakMap<Prepared, Partial<Record<LayerId, number>>>()
/** A cheap fingerprint of what a layer draws; equal prints mean a choice left that layer as it was. */
export function fingerprint(p: Prepared, id: LayerId): number {
  let cached = prints.get(p)
  if (!cached) prints.set(p, (cached = {}))
  if (cached[id] !== undefined) return cached[id]!
  const L = p.lines,
    b = p.blueprint
  let h = 2166136261
  const add = (a: ArrayLike<number> | undefined) => (h = hashArray(h, a))
  switch (id) {
    case 'seed':
      add(L.coast?.xyz)
      add(L.bandEdges?.xyz)
      break
    case 'plates':
      add(L.plates?.xyz)
      if (b.body === 'solid') add(b.plates.continental)
      break
    case 'terrain':
      add(L.coast?.xyz)
      add(L.contours?.xyz)
      break
    case 'climate':
      add(L.isotherms?.xyz)
      for (const lines of Object.values(p.hatches)) add(lines.xyz)
      break
    case 'water':
      add(L.coast?.xyz)
      add(L.rivers?.xyz)
      add(L.lakes?.xyz)
      break
    case 'light':
      if (p.art.body === 'solid') add(p.art.hachures)
      break
    case 'air':
      add([b.air.scaleHeight, b.air.density])
      break
    case 'weather':
      add(L.wind?.xyz)
      add(L.storms?.xyz)
      break
    case 'orbit':
      add(b.moons.flatMap(m => [m.orbit, m.radius]))
      add(b.rings.flatMap(r => [r.inner, r.outer, r.opacity]))
      break
    case 'bands':
      add(L.bandEdges?.xyz)
      add(L.belts?.xyz)
      break
    case 'flow':
      add(L.flow?.xyz)
      break
    case 'storms':
      add(L.storms?.xyz)
      break
  }
  cached[id] = h
  return h
}
