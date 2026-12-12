import { resolveWorld, sampleGrid, type Blueprint, type BlueprintGrid, type Polylines, type SolidBlueprint } from 'planetory'
import type { Art, SolidArt } from './art.js'
import { print, type TracedLines } from './morph.js'
import { cloudLevel as levelOf, CLOUD_N, CLOUD_POINTS, COAST_H, COAST_W, type Fields } from './fields.js'
import type { MorphMoon, MorphRing } from './morph.js'
import type { LayerId } from './steps.js'

/*
 * The wizard's drawings on a 2D canvas: one globe drawn layer by layer as an
 * engineering plate, and the same layers as flat map sheets that roll up into
 * the globe. Every line comes from the world's blueprint and its line art.
 */
type V3 = [number, number, number]
const TAU = Math.PI * 2
export const INK = '232,228,220'
export const ACC = '227,168,87'
export const BG = '18,18,19'
export const rgba = (c: string, a: number) => `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`
export const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
export const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const MONO = '500 11px ui-monospace, "SF Mono", Menlo, monospace'

/* ------------------------------------------------------------- vectors --- */

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const dirOf = (lon: number, lat: number): V3 => [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
type M3 = number[]
const mul = (a: M3, b: M3): M3 => {
  const o = new Array<number>(9).fill(0)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c]
  return o
}
const rotX = (a: number): M3 => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)]
const rotY = (a: number): M3 => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)]
const rotZ = (a: number): M3 => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1]
const apply = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
]
const applyT = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
]

/* --------------------------------------------------------------- lines --- */

/**
 * Polylines with their directions. During a morph, lines no blend can carry
 * are swapped: the new lines (only those flagged in `grow`, when it is set)
 * draw in to `reach` of their length while the `swap` lines they replace
 * draw back to 1 - `reach`, so the ink on screen moves from one to the other
 * without a dip, and lines both sides share stay put.
 */
export type Lines = Polylines & { xyz: Float32Array; count: number; swap?: Lines; reach?: number; grow?: Uint8Array }

/** A print of each line of a set (its points and tag). */
function linePrints(l: Lines) {
  const out = new Array<number>(l.count)
  for (let i = 0; i < l.count; i++) {
    let h = Math.imul(2166136261 ^ l.tags[i], 16777619)
    for (let j = l.starts[i] * 3; j < l.starts[i + 1] * 3; j++) h = Math.imul(h ^ Math.round(l.xyz[j] * 1e5), 16777619)
    out[i] = h >>> 0
  }
  return out
}
/**
 * The swap from `from` to `to`: lines only `to` has grow in, lines only
 * `from` has give way, shared lines stay. Undefined when nothing differs.
 */
export function swapLines(from: Lines | undefined, to: Lines | undefined): Lines | undefined {
  if (!to && !from) return undefined
  const next =
    to ?? prep({ points: new Float32Array(0), values: new Float32Array(0), starts: Uint32Array.of(0), tags: new Float32Array(0) })
  if (!from) return { ...next, reach: 0 }
  const a = linePrints(from),
    b = linePrints(next)
  const inA = new Set(a),
    inB = new Set(b)
  const grow = Uint8Array.from(b, h => (inA.has(h) ? 0 : 1))
  const gone = a.map((h, i) => (inB.has(h) ? -1 : i)).filter(i => i >= 0)
  if (!gone.length && !grow.some(Boolean)) return undefined
  const starts = [0],
    tags: number[] = []
  let n = 0
  for (const i of gone) {
    n += from.starts[i + 1] - from.starts[i]
    starts.push(n)
    tags.push(from.tags[i])
  }
  const xyz = new Float32Array(n * 3),
    values = new Float32Array(n)
  let k = 0
  for (const i of gone) {
    xyz.set(from.xyz.subarray(from.starts[i] * 3, from.starts[i + 1] * 3), k * 3)
    values.set(from.values.subarray(from.starts[i], from.starts[i + 1]), k)
    k += from.starts[i + 1] - from.starts[i]
  }
  const swap: Lines = {
    points: new Float32Array(0),
    values,
    starts: Uint32Array.from(starts),
    tags: Float32Array.from(tags),
    xyz,
    count: gone.length,
  }
  return { ...next, swap, grow, reach: 0 }
}
export function prep(l: Polylines): Lines {
  const n = l.values.length,
    xyz = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const lon = l.points[i * 2],
      lat = l.points[i * 2 + 1],
      c = Math.cos(lat)
    xyz[i * 3] = c * Math.cos(lon)
    xyz[i * 3 + 1] = Math.sin(lat)
    xyz[i * 3 + 2] = c * Math.sin(lon)
  }
  return { ...l, xyz, count: l.starts.length - 1 }
}
class Builder {
  points: number[] = []
  values: number[] = []
  starts = [0]
  tags: number[] = []
  add(v: V3, value = 0) {
    this.points.push(Math.atan2(v[2], v[0]), Math.asin(Math.max(-1, Math.min(1, v[1]))))
    this.values.push(value)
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
  build() {
    return prep({
      points: Float32Array.from(this.points),
      values: Float32Array.from(this.values),
      starts: Uint32Array.from(this.starts),
      tags: Float32Array.from(this.tags),
    })
  }
}
function smallCircle(b: Builder, axis: V3, r: number, tag = 0, steps = 160) {
  const a = norm(axis)
  const u = norm(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
    v = cross(a, u)
  for (let s = 0; s <= steps; s++) {
    const t = (s / steps) * TAU
    const c = Math.cos(r),
      k = Math.sin(r)
    b.add(
      [
        a[0] * c + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * k,
        a[1] * c + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * k,
        a[2] * c + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * k,
      ],
      s / steps,
    )
  }
  b.end(tag)
}
/** Meridians every 15° and parallels every 15°; tag 0 minor, 1 every 30°, 2 prime meridian, 3 equator. */
export const GRATICULE = (() => {
  const b = new Builder()
  for (let lon = -180; lon < 180; lon += 15) {
    for (let lat = -90; lat <= 90; lat += 3) b.add(dirOf((lon * Math.PI) / 180, (lat * Math.PI) / 180))
    b.end(lon === 0 ? 2 : lon % 30 === 0 ? 1 : 0)
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    for (let lon = -180; lon <= 180; lon += 3) b.add(dirOf((lon * Math.PI) / 180, (lat * Math.PI) / 180))
    b.end(lat === 0 ? 3 : lat % 30 === 0 ? 1 : 0)
  }
  return b.build()
})()

/* ------------------------------------------------------------- mappers --- */

/** Scratch output of every projection: screen point, facing (> 0 visible) and, on sheets, map longitude. */
let PX = 0,
  PY = 0,
  PF = 0,
  PL = 0,
  /** Depth toward the viewer of the last equator-plane point (planet radii). */
  PZ = 0

interface Mapper {
  /** Sheets wrap at the map's edge; a stroke must break there. */
  wraps: boolean
  /** A planet direction at relative height h. */
  at(x: number, y: number, z: number, h: number): void
  /** A point in the equator frame, in planet radii (rings, moons, the axis). */
  equator(x: number, y: number, z: number): void
  /** The planet disc on screen, once the map is a sphere. */
  disc(): { x: number; y: number; r: number } | undefined
  /** The view-space sun in planet directions. */
  sun: V3
}

/** How the renderer turns a planet at clock time 0, and where its sun is (view space). */
export type Pose = { axis: { tilt: number; longitude: number; spinPhase: number }; sun: readonly number[] }
/** The sheet turn that rolls up into this pose: Rz(longitude) · Rx(tilt), with the sheet centre facing the viewer. */
export function poseTurn(pose: Pose) {
  return { s: mul(rotZ(pose.axis.longitude), rotX(pose.axis.tilt)), lon0: pose.axis.spinPhase + Math.PI / 2 }
}
/** Blend two turns and renormalise (good enough between nearby turns; the curl only uses it for its approach). */
export function blendTurn(a: M3, b: M3, t: number): M3 {
  const m = a.map((v, i) => v + (b[i] - v) * t)
  const x = norm([m[0], m[3], m[6]]),
    y0: V3 = [m[1], m[4], m[7]]
  const d = dot(x, y0)
  const y = norm([y0[0] - x[0] * d, y0[1] - x[1] * d, y0[2] - x[2] * d]),
    z = cross(x, y)
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]
}
export { rotX, mul }

/** View the planet slightly above its equator so the axis shows its tilt on screen and rings stay visible. */
export function axisViewPose(p: Pose): Pose {
  const axis = { tilt: 0.35, longitude: -p.axis.tilt, spinPhase: p.axis.spinPhase }
  const planetSun = new GlobeMap(0, 0, 1).turn(p).sun
  const m = mul(mul(rotZ(axis.longitude), rotX(axis.tilt)), rotY(axis.spinPhase))
  return { axis, sun: apply(m, planetSun) }
}
export type { M3 }

/** An orthographic globe turned as the renderer turns the planet: Rz(axis longitude) · Rx(tilt) · Ry(spin). */
export class GlobeMap implements Mapper {
  wraps = false
  m: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  e: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  sun: V3 = [0, 0, 1]
  constructor(
    public cx: number,
    public cy: number,
    public r: number,
  ) {}
  turn(pose: Pose) {
    const { tilt, longitude, spinPhase } = pose.axis
    this.e = mul(rotZ(longitude), rotX(tilt))
    this.m = mul(this.e, rotY(spinPhase))
    this.sun = norm(applyT(this.m, pose.sun as V3))
    return this
  }
  at(x: number, y: number, z: number, h: number) {
    const m = this.m,
      k = 1 + h
    const vx = (m[0] * x + m[1] * y + m[2] * z) * k,
      vy = (m[3] * x + m[4] * y + m[5] * z) * k,
      vz = (m[6] * x + m[7] * y + m[8] * z) * k
    PX = this.cx + vx * this.r
    PY = this.cy - vy * this.r
    PF = vz > 0 || (h > 0 && vx * vx + vy * vy > 1) ? 1 : -1
  }
  equator(x: number, y: number, z: number) {
    const e = this.e
    const vx = e[0] * x + e[1] * y + e[2] * z,
      vy = e[3] * x + e[4] * y + e[5] * z,
      vz = e[6] * x + e[7] * y + e[8] * z
    PX = this.cx + vx * this.r
    PY = this.cy - vy * this.r
    PF = vz < 0 && vx * vx + vy * vy < 1 ? -1 : 1
    PZ = vz
  }
  disc() {
    return { x: this.cx, y: this.cy, r: this.r }
  }
  /** Screen position of a planet direction (no visibility). */
  screen(v: V3): [number, number, boolean] {
    this.at(v[0], v[1], v[2], 0)
    return [PX, PY, PF > 0]
  }
}

/**
 * A flat equirectangular sheet that rolls into a tube (`roll`) and pinches into
 * a sphere (`pinch`). At full pinch it equals a GlobeMap whose spin is
 * `lon0 - π/2` under the sheet's own turn `s`.
 */
export class SheetMap implements Mapper {
  wraps = true
  roll = 0
  pinch = 0
  lon0 = 0
  s: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  /** Centre offset in planet radii (view space), screen centre and pixels per radius. */
  C: V3 = [0, 0, 0]
  cx = 0
  cy = 0
  unit = 100
  /** Perspective strength: 1 / camera distance in planet radii; 0 is orthographic. */
  perspective = 1 / 11
  /** Screen lift in planet radii, after projection: stacked sheets each seen from the same height. */
  lift = 0
  sun: V3 = [0, 0, 1]
  e: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  emit(lam: number, phi: number, h: number) {
    const a = this.roll,
      b = this.pinch
    let X: number, Z: number, nX: number, nZ: number
    if (a < 1e-3) {
      X = -lam
      Z = 1
      nX = 0
      nZ = 1
    } else {
      const R = 1 / a,
        t = lam * a
      X = -R * Math.sin(t)
      Z = 1 - R * (1 - Math.cos(t))
      nX = -Math.sin(t)
      nZ = Math.cos(t)
    }
    const pinch = 1 + (Math.cos(phi) - 1) * b
    const Y = phi + (Math.sin(phi) - phi) * b
    const k = 1 + h * b
    const cp = Math.cos(phi * b),
      sp = Math.sin(phi * b)
    const m = this.s
    const x = X * pinch * k,
      y = Y * k,
      z = Z * pinch * k
    const vx = m[0] * x + m[1] * y + m[2] * z + this.C[0],
      vy = m[3] * x + m[4] * y + m[5] * z + this.C[1],
      vz = m[6] * x + m[7] * y + m[8] * z + this.C[2]
    const nx = nX * cp,
      ny = sp,
      nz = nZ * cp
    const wx = m[0] * nx + m[1] * ny + m[2] * nz,
      wy = m[3] * nx + m[4] * ny + m[5] * nz,
      wz = m[6] * nx + m[7] * ny + m[8] * nz
    const scale = this.unit / (1 - vz * this.perspective)
    PX = this.cx + vx * scale
    PY = this.cy - vy * scale - this.lift * this.unit
    // Facing: the surface normal against the direction to the eye.
    const ex = -vx * this.perspective,
      ey = -vy * this.perspective,
      ez = 1 - vz * this.perspective
    PF = wx * ex + wy * ey + wz * ez
    if (h > 0 && b > 0.98) {
      const dx = vx - this.C[0],
        dy = vy - this.C[1]
      if (dx * dx + dy * dy > 1) PF = 1
    }
    PL = lam
  }
  lam(lon: number) {
    const l = lon - this.lon0
    return ((((l + Math.PI) % TAU) + TAU) % TAU) - Math.PI
  }
  at(x: number, y: number, z: number, h: number) {
    this.emit(this.lam(Math.atan2(z, x)), Math.asin(Math.max(-1, Math.min(1, y))), h)
  }
  equator(x: number, y: number, z: number) {
    const v = apply(this.e, [x, y, z])
    const vx = v[0] + this.C[0],
      vy = v[1] + this.C[1],
      vz = v[2] + this.C[2]
    const scale = this.unit / (1 - vz * this.perspective)
    PX = this.cx + vx * scale
    PY = this.cy - vy * scale - this.lift * this.unit
    PF = v[2] < 0 && v[0] * v[0] + v[1] * v[1] < 1 ? -1 : 1
    PZ = v[2]
  }
  disc() {
    if (this.pinch < 0.999) return undefined
    const scale = this.unit / (1 - this.C[2] * this.perspective)
    return { x: this.cx + this.C[0] * scale, y: this.cy - this.C[1] * scale - this.lift * this.unit, r: scale }
  }
}

/* ------------------------------------------------------------ stroking --- */

type StrokeOptions = {
  h?: number
  c?: string
  a: number
  w: number
  /** Alpha of the far side, as a share of `a`; 0 hides it. */
  back?: number
  prog?: number
  tag?: (tag: number) => boolean
  /** Draw only every n-th line. */
  every?: number
  dash?: number[]
  dashOffset?: number
  /** Width and alpha buckets chosen per vertex value. */
  bucket?: (value: number) => number
  widths?: number[]
  alphas?: number[]
}
/** When set, globe strokes fade toward the night side (sun in planet directions). */
let LIT: V3 | null = null
const LIT_ALPHA = [1, 0.62, 0.38]

export function stroke(ctx: CanvasRenderingContext2D, m: Mapper, l: Lines | undefined, o: StrokeOptions, frac = 1) {
  if (!l || o.a <= 0.002 || frac <= 0) return
  let reach = 1
  if (l.reach !== undefined) {
    if (l.swap) stroke(ctx, m, l.swap, o, frac * (1 - l.reach))
    reach = l.reach
  }
  const h = o.h ?? 0,
    prog = o.prog ?? 1
  const buckets = o.widths?.length ?? 1,
    lit = LIT,
    shades = lit ? 3 : 1,
    per = buckets * shades
  const paths: Path2D[] = []
  for (let k = 0; k < per * 2; k++) paths.push(new Path2D())
  for (let i = 0; i < l.count; i++) {
    if (o.tag && !o.tag(l.tags[i])) continue
    if (o.every && i % o.every) continue
    const s = l.starts[i]
    let n = l.starts[i + 1] - s
    if (prog < 1) n = Math.floor(n * clamp01(prog * 1.7 - (i / Math.max(1, l.count)) * 0.7))
    const f = l.grow && !l.grow[i] ? frac : frac * reach
    if (f < 1) n = Math.round(n * f)
    if (n < 2) continue
    let previous = -1,
      previousLam = 0
    for (let j = s; j < s + n; j++) {
      m.at(l.xyz[j * 3], l.xyz[j * 3 + 1], l.xyz[j * 3 + 2], h)
      const visible = PF > 0 ? 1 : 0
      const bucket = o.bucket ? o.bucket(l.values[j]) : 0
      let shade = 0
      if (lit) {
        const d = l.xyz[j * 3] * lit[0] + l.xyz[j * 3 + 1] * lit[1] + l.xyz[j * 3 + 2] * lit[2]
        shade = d > 0.1 ? 0 : d > -0.1 ? 1 : 2
      }
      const index = visible * per + bucket * shades + shade
      const seam = m.wraps && Math.abs(PL - previousLam) > 3
      if (index !== previous || seam) {
        if (previous >= 0 && !seam && Math.floor(previous / per) === visible) paths[previous].lineTo(PX, PY)
        paths[index].moveTo(PX, PY)
      } else paths[index].lineTo(PX, PY)
      previous = index
      previousLam = PL
    }
  }
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (o.dash) {
    ctx.setLineDash(o.dash)
    ctx.lineDashOffset = o.dashOffset ?? 0
  }
  const c = o.c ?? INK
  for (let k = 0; k < buckets; k++)
    for (let s = 0; s < shades; s++) {
      ctx.lineWidth = o.widths ? o.widths[k] : o.w
      const a = (o.alphas ? o.alphas[k] * o.a : o.a) * (lit ? LIT_ALPHA[s] : 1)
      if (o.back) {
        ctx.strokeStyle = rgba(c, a * o.back)
        ctx.stroke(paths[k * shades + s])
      }
      ctx.strokeStyle = rgba(c, a)
      ctx.stroke(paths[per + k * shades + s])
    }
  ctx.setLineDash([])
}

/* --------------------------------------------------------------- scene --- */

export type Prepared = {
  blueprint: Blueprint
  art: Art
  /** The fields its field lines are traced from, for morphs (and the limb section). */
  fields?: Fields
  lines: Record<string, Lines>
  hatches: Record<string, Lines>
  /** Sorted summits, highest first: longitude, latitude, altitude. */
  summits: number[][]
  /** The field lines as traced, to rebuild a sketch around them. */
  traced?: TracedLines
  /** The cloud potential above which a point is cloud, for the cloud cover shown. */
  cloudLevel?: number
  /** During a morph: the drawing being replaced, for marks that are not lines, shown at 1 - `reach`. */
  outgoing?: Prepared
  reach?: number
}
export function prepare(blueprint: Blueprint, art: Art, fields?: Fields, traced?: TracedLines): Prepared {
  const lines: Record<string, Lines> = {}
  const hatches: Record<string, Lines> = {}
  let summits: number[][] = []
  if (blueprint.body === 'solid' && art.body === 'solid') {
    Object.assign(lines, {
      coast: traced?.coast ?? prep(blueprint.coastline),
      plates: traced?.plates ?? prep(blueprint.plates.outlines),
      rivers: prep(blueprint.drainage.rivers),
      lakes: prep(blueprint.drainage.lakes),
      regions: prep(art.regions),
      waterlines: prep(art.waterlines),
      wind: prep(art.wind),
      storms: prep(art.storms),
    })
    for (const key of ['contours', 'bathymetry', 'isotherms'] as const) if (traced?.[key]) lines[key] = traced[key]!
    Object.assign(hatches, traced?.hatches ?? {})
    for (let i = 0; i < art.peaks.length; i += 3) summits.push([art.peaks[i], art.peaks[i + 1], art.peaks[i + 2]])
    summits = summits.sort((a, b) => b[2] - a[2])
  } else if (art.body === 'gas') {
    Object.assign(lines, { belts: prep(art.belts), flow: prep(art.flow), storms: prep(art.storms) })
    if (traced?.bandEdges) lines.bandEdges = traced.bandEdges
  }
  const cloudLevel =
    blueprint.body === 'solid' && fields?.body === 'solid' && fields.clouds
      ? levelOf(fields.clouds.quantiles, blueprint.weather.cloudCover)
      : undefined
  return { blueprint, art, fields, lines, hatches, summits, traced, cloudLevel }
}

/** How a layer is drawn now: colour, alpha, draw-in progress, clock, and whether it is the focus or only context. */
/** `ghost` is the first step's ghost's own progress, while a new world morphs in under a still graticule. */
export type Look = { c: string; a: number; prog: number; t: number; focus: boolean; age: number; sheet?: boolean }

const solid = (p: Prepared) => p.blueprint as SolidBlueprint
const solidArt = (p: Prepared) => p.art as SolidArt
/**
 * Marks that are not lines (summits, slope strokes, jet arrows) during a
 * morph: when the replaced drawing's marks differ, its marks give way at
 * 1 - reach while the new ones come in at reach; otherwise only the new.
 */
function marks(p: Prepared, key: (q: Prepared) => number, draw: (q: Prepared, weight: number) => void, weight = 1) {
  const o = p.outgoing,
    r = p.reach ?? 1
  if (!o || r >= 1 || key(o) === key(p)) return draw(p, weight)
  marks(o, key, draw, weight * (1 - r))
  if (r > 0) draw(p, weight * r)
}

function drawGraticule(ctx: CanvasRenderingContext2D, m: Mapper, look: Look) {
  const back = look.sheet ? 0 : look.focus ? 0.28 : 0
  stroke(ctx, m, GRATICULE, { a: look.a * 0.22, w: 0.6, c: look.c, back, prog: look.prog, tag: t => t === 0 })
  stroke(ctx, m, GRATICULE, { a: look.a * 0.45, w: 0.75, c: look.c, back, prog: look.prog, tag: t => t === 1 || t === 2 })
  stroke(ctx, m, GRATICULE, { a: look.a * 0.8, w: 1.05, c: look.c, back, prog: look.prog, tag: t => t === 3 })
}

const rotate = (v: V3, axis: V3, angle: number): V3 => {
  const c = Math.cos(angle),
    s = Math.sin(angle),
    k = cross(axis, v),
    d = dot(axis, v)
  return [
    v[0] * c + k[0] * s + axis[0] * d * (1 - c),
    v[1] * c + k[1] * s + axis[1] * d * (1 - c),
    v[2] * c + k[2] * s + axis[2] * d * (1 - c),
  ]
}

/** Plate outlines inset a hair toward their own centre, convergent stretches toothed, drift arrows from the Euler poles. */
function drawPlates(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, l = p.lines.plates, frac = 1) {
  if (!l || frac <= 0) return
  let reach = 1
  if (l.reach !== undefined) {
    if (l.swap) drawPlates(ctx, p.outgoing ?? p, m, look, l.swap, frac * (1 - l.reach))
    reach = l.reach
  }
  if (p.blueprint.body !== 'solid') return
  const b = solid(p),
    plates = b.plates
  const drift = look.focus && !look.sheet ? (1 - ease(look.prog)) * 0.3 : 0
  const front = new Path2D(),
    hidden = new Path2D(),
    teeth = new Path2D(),
    rift = new Path2D()
  const centre = (k: number): V3 => [plates.centre[k * 3], plates.centre[k * 3 + 1], plates.centre[k * 3 + 2]]
  for (let i = 0; i < l.count; i++) {
    const k = l.tags[i]
    // A plate growing in during a morph may not be in this blueprint yet: no inset, drift or teeth for it.
    const known = k < plates.count
    const first: V3 = [l.xyz[l.starts[i] * 3], l.xyz[l.starts[i] * 3 + 1], l.xyz[l.starts[i] * 3 + 2]]
    const c = known ? centre(k) : first
    const spin: V3 = known ? [plates.spin[k * 3], plates.spin[k * 3 + 1], plates.spin[k * 3 + 2]] : [0, 1, 0]
    const speed = Math.hypot(...spin) || 1,
      axis = norm(spin)
    let previousLam = 0,
      previousVisible = -1
    const end = l.starts[i] + Math.round((l.starts[i + 1] - l.starts[i]) * (l.grow && !l.grow[i] ? frac : frac * reach))
    if (end - l.starts[i] < 2) continue
    for (let j = l.starts[i]; j < end; j++) {
      let v: V3 = [l.xyz[j * 3], l.xyz[j * 3 + 1], l.xyz[j * 3 + 2]]
      if (known) v = norm([v[0] + (c[0] - v[0]) * 0.012, v[1] + (c[1] - v[1]) * 0.012, v[2] + (c[2] - v[2]) * 0.012])
      if (drift && known) v = rotate(v, axis, -drift * speed)
      m.at(v[0], v[1], v[2], 0)
      const visible = PF > 0 ? 1 : 0
      const target = visible ? front : hidden
      const seam = m.wraps && Math.abs(PL - previousLam) > 3
      if (j === l.starts[i] || seam || visible !== previousVisible) target.moveTo(PX, PY)
      else target.lineTo(PX, PY)
      previousLam = PL
      previousVisible = visible
      if ((!look.focus && look.age > 0) || !known) continue
      const value = l.values[j],
        every = look.sheet ? 4 : 3
      if (visible && (j - l.starts[i]) % every === 0 && value > 0.06) {
        // Subduction teeth point into this plate, sized by the closing speed.
        const x0 = PX,
          y0 = PY
        const inward = norm([v[0] + (c[0] - v[0]) * 0.02, v[1] + (c[1] - v[1]) * 0.02, v[2] + (c[2] - v[2]) * 0.02])
        m.at(inward[0], inward[1], inward[2], 0)
        // On a sheet, a mark that would cross the map's edge is left out.
        if (m.wraps && Math.abs(PL - previousLam) > 3) continue
        const dx = PX - x0,
          dy = PY - y0,
          len = Math.hypot(dx, dy) || 1
        const s = Math.min(4.2, 1.8 + 3.4 * value)
        teeth.moveTo(x0 - (dy / len) * s * 0.6, y0 + (dx / len) * s * 0.6)
        teeth.lineTo(x0 + (dx / len) * s, y0 + (dy / len) * s)
        teeth.lineTo(x0 + (dy / len) * s * 0.6, y0 - (dx / len) * s * 0.6)
      } else if (visible && (j - l.starts[i]) % every === 1 && value < -0.06) {
        // Spreading ridges: short ticks across the edge.
        const x0 = PX,
          y0 = PY
        const inward = norm([v[0] + (c[0] - v[0]) * 0.012, v[1] + (c[1] - v[1]) * 0.012, v[2] + (c[2] - v[2]) * 0.012])
        m.at(inward[0], inward[1], inward[2], 0)
        if (m.wraps && Math.abs(PL - previousLam) > 3) continue
        rift.moveTo(x0, y0)
        rift.lineTo(x0 + (PX - x0) * 2.4, y0 + (PY - y0) * 2.4)
      }
    }
  }
  ctx.lineJoin = 'round'
  if (!look.sheet) {
    ctx.lineWidth = 0.7
    ctx.strokeStyle = rgba(look.c, look.a * (look.focus ? 0.16 : 0.06))
    ctx.stroke(hidden)
  }
  ctx.lineWidth = look.focus ? 1.15 : 0.8
  ctx.strokeStyle = rgba(look.c, look.a * (look.focus ? 0.9 : 0.55))
  ctx.stroke(front)
  const p2 = ease(look.prog) * Math.min(1, frac * reach)
  ctx.fillStyle = rgba(look.c, look.a * 0.75 * p2)
  ctx.fill(teeth)
  ctx.lineWidth = 0.8
  ctx.strokeStyle = rgba(look.c, look.a * 0.6 * p2)
  ctx.stroke(rift)
  if (!look.focus) return
  // Drift at each plate centre: v = spin × centre.
  for (let k = 0; k < plates.count; k++) {
    const c = centre(k)
    const spin: V3 = [plates.spin[k * 3], plates.spin[k * 3 + 1], plates.spin[k * 3 + 2]]
    const velocity = cross(spin, c),
      speed = Math.hypot(...velocity)
    if (speed < 1e-3) continue
    const u: V3 = [velocity[0] / speed, velocity[1] / speed, velocity[2] / speed]
    const length = 0.05 + speed * 0.12
    const along = (t: number) => norm([c[0] + u[0] * t * length, c[1] + u[1] * t * length, c[2] + u[2] * t * length])
    m.at(...along(-0.5), 0)
    if (PF <= 0) continue
    const x0 = PX,
      y0 = PY
    m.at(...along(0.5), 0)
    const x1 = PX,
      y1 = PY
    const dx = x1 - x0,
      dy = y1 - y0,
      dl = Math.hypot(dx, dy) || 1
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.strokeStyle = rgba(look.c, look.a * 0.9 * p2)
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x1 - (dx / dl) * 6 - (dy / dl) * 3, y1 - (dy / dl) * 6 + (dx / dl) * 3)
    ctx.lineTo(x1 - (dx / dl) * 6 + (dy / dl) * 3, y1 - (dy / dl) * 6 - (dx / dl) * 3)
    ctx.closePath()
    ctx.fillStyle = rgba(look.c, look.a * 0.9 * p2)
    ctx.fill()
    // Continental plates: a solid dot; oceanic: an open ring (between the two while a morph changes it).
    m.at(...c, 0)
    ctx.beginPath()
    ctx.arc(PX, PY, 2.3, 0, TAU)
    const continental = Number(plates.continental[k])
    if (continental > 0) {
      ctx.fillStyle = rgba(look.c, look.a * 0.9 * p2 * continental)
      ctx.fill()
    }
    if (continental < 1) {
      ctx.strokeStyle = rgba(look.c, look.a * 0.9 * p2 * (1 - continental))
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }
}

function drawTerrain(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines
  if (look.sheet) {
    stroke(ctx, m, L.coast, { a: look.a * 0.85, w: 0.9, c: look.c, prog: look.prog })
    stroke(ctx, m, L.contours, { a: look.a * 0.55, w: 0.6, c: look.c, prog: look.prog, tag: t => t === 3 || t === 5 })
    return
  }
  if (look.focus) stroke(ctx, m, L.bathymetry, { a: look.a * 0.3, w: 0.6, c: look.c, prog: look.prog, dash: [2, 3] })
  stroke(ctx, m, L.coast, {
    a: look.a * (look.focus ? 0.85 : 0.6),
    w: look.focus ? 1.05 : 0.85,
    c: look.c,
    prog: look.prog,
    back: look.sheet ? 0 : 0.1,
  })
  if (look.focus || look.age <= 1) {
    stroke(ctx, m, L.contours, { a: look.a * 0.42, w: 0.6, c: look.c, prog: look.prog, tag: t => t <= 2 })
    stroke(ctx, m, L.contours, { a: look.a * 0.65, w: 0.75, c: look.c, prog: look.prog, tag: t => t > 2 && t <= 4 })
  }
  stroke(ctx, m, L.contours, { a: look.a * (look.focus ? 0.95 : 0.5), w: 0.95, c: look.c, prog: look.prog, tag: t => t > 4 })
  if (!look.focus) return
  marks(
    p,
    q => print(solidArt(q).peaks),
    (q, weight) => {
      if (q.blueprint.body !== 'solid') return
      ctx.fillStyle = rgba(look.c, look.a * ease(look.prog) * weight)
      for (const [lon, lat] of q.summits.slice(0, 16)) {
        m.at(...dirOf(lon, lat), 0)
        if (PF <= 0) continue
        ctx.beginPath()
        ctx.moveTo(PX, PY - 3.6)
        ctx.lineTo(PX + 3.1, PY + 2.1)
        ctx.lineTo(PX - 3.1, PY + 2.1)
        ctx.closePath()
        ctx.fill()
      }
    },
  )
}

const BIOME_LOOK: Record<string, { a: number; w: number; dash?: number[] }> = {
  desert: { a: 0.8, w: 1.5, dash: [0.1, 4.2] },
  grass: { a: 0.65, w: 0.75 },
  forest: { a: 0.72, w: 0.7 },
  jungle: { a: 0.8, w: 0.65 },
  tundra: { a: 0.62, w: 0.7 },
  rock: { a: 0.85, w: 0.8 },
  snow: { a: 0.7, w: 0.7 },
  seaice: { a: 0.5, w: 0.6 },
}
function drawClimate(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  if (look.sheet) {
    // Flat sheets: biome regions as outlines; slanted hatching would turn to mud.
    stroke(ctx, m, p.lines.regions, { a: look.a * 0.75, w: 0.8, c: look.c, prog: look.prog })
    stroke(ctx, m, p.lines.isotherms, { a: look.a * 0.55, w: 0.8, c: look.c, prog: look.prog, dash: [6, 4, 1, 4] })
    return
  }
  const fade = look.focus ? 1 : look.age <= 1 ? 0.45 : 0.22
  for (const [name, l] of Object.entries(p.hatches)) {
    const s = BIOME_LOOK[name]
    if (!s) continue
    stroke(ctx, m, l, { a: look.a * s.a * fade, w: s.w, c: look.c, prog: look.prog, dash: s.dash })
  }
  stroke(ctx, m, p.lines.isotherms, { a: look.a * (look.focus ? 0.6 : 0.3), w: 0.8, c: look.c, prog: look.prog, dash: [7, 4, 1, 4] })
}

const glacials = new WeakMap<Blueprint, number>()
/** A world's glacier ice, 0..1: its own setting or its kind's. */
function glacialOf(b: Blueprint) {
  let g = glacials.get(b)
  if (g === undefined) glacials.set(b, (g = b.world.ice ?? resolveWorld(b.world).style.look.glacial))
  return g
}
function drawWater(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines
  // Glacier ice over snow and frozen sea: crevasse dashes from some ice, crossed by cracks toward glacial.
  const r = p.reach ?? 1,
    glacial = p.outgoing ? glacialOf(p.outgoing.blueprint) * (1 - r) + glacialOf(p.blueprint) * r : glacialOf(p.blueprint)
  const ice = p.hatches.ice
  if (ice && glacial > 0) {
    const fade = look.focus ? 1 : look.age <= 1 ? 0.5 : 0.25
    const dashes = Math.min(1, glacial / 0.45),
      cracks = clamp01((glacial - 0.45) / 0.55)
    stroke(ctx, m, ice, { a: look.a * 0.75 * dashes * fade, w: 0.7, c: look.c, prog: look.prog, tag: t => t === 0 })
    if (cracks > 0) stroke(ctx, m, ice, { a: look.a * 0.6 * cracks * fade, w: 0.6, c: look.c, prog: look.prog, tag: t => t === 1 })
  }
  if (look.focus && !look.sheet) {
    const waterline = [0.5, 0.32, 0.2, 0.12]
    for (let k = 1; k <= 4; k++)
      stroke(ctx, m, L.waterlines, { a: look.a * waterline[k - 1], w: 0.6, c: look.c, prog: look.prog, tag: t => t === k })
  }
  stroke(ctx, m, L.coast, {
    a: look.a * (look.focus ? 1 : 0.75),
    w: look.focus ? 1.35 : 1,
    c: look.c,
    prog: look.prog,
    back: look.sheet ? 0 : 0.12,
  })
  stroke(ctx, m, L.rivers, {
    a: look.a,
    w: 1,
    c: look.c,
    prog: look.prog,
    bucket: s => (s < 0.16 ? 0 : s < 0.32 ? 1 : s < 0.55 ? 2 : 3),
    widths: [0.35, 0.5, 0.85, 1.3],
    alphas: look.focus ? [0.18, 0.45, 0.72, 0.95] : [0, look.age <= 1 ? 0.25 : 0, 0.45, 0.65],
  })
  stroke(ctx, m, L.lakes, { a: look.a * (look.focus ? 0.95 : 0.6), w: 0.9, c: look.c, prog: look.prog })
}

/** Terminator, night hatching, slope hachures and summit shadows near the terminator. */
function drawLight(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  stroke(ctx, m, GRATICULE, { a: look.a, w: 1.6, c: look.c, prog: look.prog, tag: t => t === 3 })
  if (p.blueprint.body === 'star') return
  look = { ...look, a: look.a * 0.45, c: INK }
  const sun = m.sun
  const term = new Builder()
  smallCircle(term, sun, Math.PI / 2, 0, 200)
  stroke(ctx, m, term.build(), { a: look.a * 0.95, w: look.focus ? 1.3 : 0.9, c: look.c, prog: look.prog })
  // The night side hatched along parallels: every run of a parallel where the sun is down.
  const night = new Builder()
  const rows = look.sheet ? 22 : 46
  for (let j = 0; j < rows; j++) {
    const lat = -Math.PI / 2 + ((j + 0.5) / rows) * Math.PI
    let open = false
    for (let i = 0; i <= 240; i++) {
      const lon = -Math.PI + (i / 240) * TAU
      const v = dirOf(lon, lat)
      const dark = dot(v, sun) < -0.02
      if (dark) {
        night.add(v)
        open = true
      } else if (open) {
        night.end(j)
        open = false
      }
    }
    if (open) night.end(j)
  }
  stroke(ctx, m, night.build(), { a: look.a * (look.focus ? 0.42 : 0.2), w: 0.6, c: look.c, prog: look.prog })

  if (p.blueprint.body !== 'solid' || look.sheet || !look.focus) return
  marks(
    p,
    q => print(q.art.body === 'solid' ? q.art.hachures : undefined),
    (q, weight) => q.blueprint.body === 'solid' && slopes(ctx, q, m, { ...look, a: look.a * weight }, sun),
  )
}
/** Slope strokes and summit shadows near the terminator. */
function slopes(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, sun: V3) {
  const art = solidArt(p),
    hc = art.hachures
  const paths = [new Path2D(), new Path2D(), new Path2D()]
  const n = Math.floor((hc.length / 5) * ease(look.prog))
  for (let i = 0; i < n; i++) {
    const lon = hc[i * 5],
      lat = hc[i * 5 + 1],
      ge = hc[i * 5 + 2],
      gn = hc[i * 5 + 3],
      slope = hc[i * 5 + 4]
    const v = dirOf(lon, lat)
    const east: V3 = [-Math.sin(lon), 0, Math.cos(lon)]
    const north: V3 = [-Math.sin(lat) * Math.cos(lon), Math.cos(lat), -Math.sin(lat) * Math.sin(lon)]
    const up: V3 = [ge * east[0] + gn * north[0], ge * east[1] + gn * north[1], ge * east[2] + gn * north[2]]
    const flat = dot(v, sun)
    if (flat < -0.05) continue
    const k = Math.min(0.9, slope * 0.06)
    const lit = dot(norm([v[0] - up[0] * k, v[1] - up[1] * k, v[2] - up[2] * k]), sun)
    const shade = clamp01((flat - lit) * 3 + (flat < 0.25 ? (0.25 - flat) * 1.2 : 0))
    if (shade < 0.12) continue
    const bucket = shade < 0.35 ? 0 : shade < 0.65 ? 1 : 2
    const len = 0.004 + Math.min(0.009, slope * 0.0012)
    m.at(v[0] + up[0] * len * 0.5, v[1] + up[1] * len * 0.5, v[2] + up[2] * len * 0.5, 0)
    if (PF <= 0) continue
    paths[bucket].moveTo(PX, PY)
    m.at(v[0] - up[0] * len * 0.5, v[1] - up[1] * len * 0.5, v[2] - up[2] * len * 0.5, 0)
    paths[bucket].lineTo(PX, PY)
  }
  ctx.lineCap = 'round'
  ;[0.3, 0.55, 0.85].forEach((a, k) => {
    ctx.strokeStyle = rgba(look.c, look.a * a)
    ctx.lineWidth = 0.6 + k * 0.25
    ctx.stroke(paths[k])
  })
  const shadows = new Path2D()
  for (const [lon, lat, altitude] of p.summits) {
    const v = dirOf(lon, lat)
    const e = dot(v, sun)
    if (e <= 0.005 || e > 0.42) continue
    const away = norm([-(sun[0] - v[0] * e), -(sun[1] - v[1] * e), -(sun[2] - v[2] * e)])
    const len = Math.min(0.16, (altitude * 0.012) / Math.max(0.02, e)) * ease(look.prog)
    m.at(...v, 0)
    if (PF <= 0) continue
    shadows.moveTo(PX, PY)
    m.at(...norm([v[0] + away[0] * len, v[1] + away[1] * len, v[2] + away[2] * len]), 0)
    shadows.lineTo(PX, PY)
  }
  ctx.strokeStyle = rgba(look.c, look.a * 0.75)
  ctx.lineWidth = 1.1
  ctx.stroke(shadows)
}

/** The air: a glow of a few scale heights, brighter toward the sun, with dashed shells at each scale height. */
function drawAir(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const d = m.disc()
  if (!d) return
  const H = Math.max(0.012, p.blueprint.air.scaleHeight) * 1.8
  const density = Math.min(1.6, p.blueprint.air.density)
  const grow = ease(look.prog)
  const sunAngle = Math.atan2(-m.sun[1] * 0 - sunView(m)[1], sunView(m)[0])
  const g = ctx.createRadialGradient(d.x, d.y, d.r * 0.985, d.x, d.y, d.r * (1 + H * 5 * grow))
  g.addColorStop(0, rgba(look.c, look.a * 0.3 * density))
  g.addColorStop(0.3, rgba(look.c, look.a * 0.09 * density))
  g.addColorStop(1, rgba(look.c, 0))
  ctx.beginPath()
  ctx.arc(d.x, d.y, d.r * (1 + H * 5), 0, TAU)
  ctx.arc(d.x, d.y, d.r * 0.985, 0, TAU, true)
  ctx.fillStyle = g
  ctx.fill()
  if (!look.focus && look.age > 1) return
  const shells = Math.max(2, Math.round(2 + density * 2))
  for (let k = 1; k <= shells; k++) {
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r * (1 + H * k * grow), sunAngle - 1.9, sunAngle + 1.9)
    ctx.setLineDash(k === 1 ? [] : [2, 4 + k * 2])
    ctx.strokeStyle = rgba(look.c, look.a * (0.75 - k * 0.12))
    ctx.lineWidth = k === 1 ? 1.1 : 0.7
    ctx.stroke()
  }
  ctx.setLineDash([])
}
/** The sun in view space for a mapper (globes keep it; sheets turn with the sheet). */
function sunView(m: Mapper): V3 {
  if (m instanceof GlobeMap) return apply(m.m, m.sun)
  if (m instanceof SheetMap) return apply(m.s, m.sun)
  return [0, 0, 1]
}

function drawWeather(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines,
    h = look.sheet ? 0 : 0.012
  if (look.focus || look.sheet)
    stroke(ctx, m, L.wind, {
      a: look.a * 0.55,
      w: 0.7,
      c: look.c,
      h,
      prog: look.prog,
      dash: [10, 7],
      dashOffset: -look.t * 14,
      every: look.sheet ? 3 : 1,
    })
  if (look.focus || look.sheet) drawClouds(ctx, p, m, look, h)
  // Storms on the far side show as hidden lines while they are the focus.
  stroke(ctx, m, L.storms, {
    a: look.a * (look.focus ? 0.95 : 0.55),
    w: look.focus ? 1.1 : 0.8,
    c: look.c,
    h,
    prog: look.prog,
    back: look.focus && !look.sheet ? 0.22 : 0,
  })
}

/**
 * Cloud as small scalloped arcs (cumulus tops) strung along the wind wherever
 * the cloud potential is above the level the cover sets: a few small ones at
 * clear skies, closing into rows and sheets at overcast. Each grows from
 * nothing as it crosses the level, so cover changes move smoothly.
 * Schematic: the rendered cloud deck is simulated on the GPU.
 */
function drawClouds(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, h: number) {
  const f = p.fields
  if (f?.body !== 'solid' || !f.clouds || p.cloudLevel === undefined) return
  const { potential, dir } = f.clouds,
    level = p.cloudLevel
  const path = new Path2D(),
    grow = ease(look.prog),
    step = look.sheet ? 2 : 1,
    reach = 0.014
  for (let i = 0; i < CLOUD_N; i += step) {
    const v = potential[i] - level
    if (v <= 0) continue
    const size = Math.min(1, v / 0.6) * grow
    if (size < 0.04) continue
    const x = CLOUD_POINTS[i * 3],
      y = CLOUD_POINTS[i * 3 + 1],
      z = CLOUD_POINTS[i * 3 + 2]
    m.at(x, y, z, h)
    if (PF <= 0) continue
    const x0 = PX,
      y0 = PY,
      l0 = PL
    m.at(x + dir[i * 3] * reach, y + dir[i * 3 + 1] * reach, z + dir[i * 3 + 2] * reach, h)
    if (m.wraps && Math.abs(PL - l0) > 3) continue
    const dx = PX - x0,
      dy = PY - y0
    const r = Math.hypot(dx, dy) * (0.35 + 0.75 * size)
    if (r < 0.4) continue
    const a = Math.atan2(dy, dx)
    path.moveTo(x0 + Math.cos(a + Math.PI) * r, y0 + Math.sin(a + Math.PI) * r)
    path.arc(x0, y0, r, a + Math.PI, a + TAU)
  }
  ctx.lineCap = 'round'
  ctx.lineWidth = look.sheet ? 0.6 : 0.75
  ctx.strokeStyle = rgba(look.c, look.a * (look.focus ? 0.55 : 0.4))
  ctx.stroke(path)
}

function drawBands(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines
  if (look.sheet) {
    // Flat sheets keep the middle edges only; four nested edges turn to felt at this angle.
    stroke(ctx, m, L.bandEdges, { a: look.a * 0.55, w: 0.6, c: look.c, prog: look.prog, tag: t => t === 2 || t === 3, every: 2 })
    return
  }
  stroke(ctx, m, L.belts, { a: look.a * 0.3, w: 0.6, c: look.c, prog: look.prog, dash: [2, 5] })
  stroke(ctx, m, L.bandEdges, { a: look.a * (look.focus ? 0.28 : 0.16), w: 0.65, c: look.c, prog: look.prog, tag: t => t === 1 || t === 4 })
  stroke(ctx, m, L.bandEdges, { a: look.a * (look.focus ? 0.75 : 0.45), w: 0.85, c: look.c, prog: look.prog, tag: t => t === 2 || t === 3 })
}
function drawFlow(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  if (!look.focus && !look.sheet && look.age > 1) return
  stroke(ctx, m, p.lines.flow, {
    a: look.a * (look.focus ? 0.6 : 0.3),
    w: 0.7,
    c: look.c,
    h: look.sheet ? 0 : 0.006,
    prog: look.prog,
    dash: [12, 6],
    dashOffset: -look.t * 16,
    every: look.sheet ? 2 : 1,
  })
  if (!look.focus || look.sheet) return
  // Jet arrows on each band boundary: which way the gas above it moves.
  marks(
    p,
    q => (q.blueprint.body === 'gas' ? print(q.blueprint.jets.flatMap(j => [j.south, j.north, j.direction])) : 0),
    (q, weight) => jetArrows(ctx, q, m, { ...look, a: look.a * weight }),
  )
}
function jetArrows(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const b = p.blueprint
  if (b.body !== 'gas') return
  ctx.fillStyle = rgba(look.c, look.a * 0.85 * ease(look.prog))
  for (const jet of b.jets) {
    const lat = (jet.south + jet.north) / 2
    if (Math.abs(lat) > 1.25 || jet.north - jet.south < 0.06) continue
    for (let k = 0; k < 6; k++) {
      const lon = (k / 6) * TAU + lat * 3
      const v = dirOf(lon, lat),
        east: V3 = [-Math.sin(lon) * jet.direction, 0, Math.cos(lon) * jet.direction]
      m.at(...v, 0.006)
      if (PF <= 0) continue
      const x0 = PX,
        y0 = PY
      m.at(...norm([v[0] + east[0] * 0.03, v[1], v[2] + east[2] * 0.03]), 0.006)
      const dx = PX - x0,
        dy = PY - y0,
        dl = Math.hypot(dx, dy) || 1
      ctx.beginPath()
      ctx.moveTo(x0 + (dx / dl) * 5, y0 + (dy / dl) * 5)
      ctx.lineTo(x0 - (dy / dl) * 2.6, y0 + (dx / dl) * 2.6)
      ctx.lineTo(x0 + (dy / dl) * 2.6, y0 - (dx / dl) * 2.6)
      ctx.closePath()
      ctx.fill()
    }
  }
}
function drawGasStorms(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const h = look.sheet ? 0 : 0.01
  const back = look.focus && !look.sheet ? 0.45 : 0
  stroke(ctx, m, p.lines.storms, {
    a: look.a * (look.focus ? 0.95 : 0.6),
    w: look.focus ? 1.15 : 0.85,
    c: look.c,
    h,
    prog: look.prog,
    tag: t => t < 100,
    back,
  })
  stroke(ctx, m, p.lines.storms, { a: look.a * 0.55, w: 0.8, c: look.c, h, prog: look.prog, tag: t => t >= 100, dash: [3, 3], back })
}

/** A ring band's radial stretches between its gaps (radii), up to `appear` of its width from the inner edge. */
function ringStretches(ring: MorphRing): [number, number][] {
  const span = ring.outer - ring.inner,
    reach = ring.inner + span * clamp01(ring.appear ?? 1)
  let out: [number, number][] = [[ring.inner, reach]]
  for (const g of ring.gaps) {
    if (g.depth <= 0.5) continue
    const a = ring.inner + span * (g.centre - g.width * 0.6),
      b = ring.inner + span * (g.centre + g.width * 0.6)
    out = out.flatMap(([x, y]): [number, number][] =>
      b <= x || a >= y
        ? [[x, y]]
        : (
            [
              [x, Math.min(a, y)],
              [Math.max(b, x), y],
            ] as [number, number][]
          ).filter(([u, v]) => v - u > 1e-4),
    )
  }
  return out
}
/**
 * Ring bands as bands: a light fill and dense fine lines between each
 * band's edges, gaps left open. The far half goes before the globe (which
 * covers it), the near half after, so the rings pass behind and in front.
 */
function drawRings(ctx: CanvasRenderingContext2D, rings: MorphRing[], m: Mapper, look: Look, part: 'back' | 'front', grow: number) {
  if (!rings.length) return
  const N = 240,
    limit = Math.floor(N * grow)
  const fill = new Path2D(),
    lines = new Path2D()
  const near = part === 'front'
  for (const ring of rings) {
    if ((ring.appear ?? 1) < 0.02) continue
    for (const [r0, r1] of ringStretches(ring)) {
      // Runs of slices on this side of the plane through the planet centre facing the viewer.
      let run: number[] = []
      const flush = () => {
        if (run.length > 1) {
          let first = true
          for (const a of run) {
            m.equator(Math.cos(a) * r1, 0, Math.sin(a) * r1)
            if (first) fill.moveTo(PX, PY)
            else fill.lineTo(PX, PY)
            first = false
          }
          for (let k = run.length - 1; k >= 0; k--) {
            m.equator(Math.cos(run[k]) * r0, 0, Math.sin(run[k]) * r0)
            fill.lineTo(PX, PY)
          }
          fill.closePath()
          const count = Math.max(2, Math.round((r1 - r0) * 40))
          for (let j = 0; j <= count; j++) {
            const r = r0 + ((r1 - r0) * j) / count
            run.forEach((a, k) => {
              m.equator(Math.cos(a) * r, 0, Math.sin(a) * r)
              if (k) lines.lineTo(PX, PY)
              else lines.moveTo(PX, PY)
            })
          }
        }
        run = []
      }
      let previous = 0,
        wasOurs = false
      for (let s = 0; s <= limit; s++) {
        const a = (s / N) * TAU
        m.equator(Math.cos(a), 0, Math.sin(a))
        const ours = PZ >= 0 === near
        if (ours) {
          if (!wasOurs && s > 0) run.push(previous)
          run.push(a)
        } else if (wasOurs) {
          run.push(a)
          flush()
        }
        previous = a
        wasOurs = ours
      }
      flush()
    }
  }
  const opacity = Math.max(
    0.35,
    Math.min(
      1,
      rings.reduce((a, r) => Math.max(a, r.opacity * (r.appear ?? 1)), 0),
    ),
  )
  ctx.fillStyle = rgba(look.c, look.a * 0.13 * opacity)
  ctx.fill(fill)
  ctx.lineWidth = 0.5
  ctx.strokeStyle = rgba(look.c, look.a * (near ? 0.5 : 0.38) * opacity)
  ctx.stroke(lines)
}
/** The rings' shadow on the lit globe, hatched along parallels: where the way to the sun crosses a band. */
export function drawRingShadow(ctx: CanvasRenderingContext2D, rings: MorphRing[], m: GlobeMap, look: Look) {
  if (!rings.length) return
  const sun = m.sun
  if (Math.abs(sun[1]) < 0.01) return
  const stretches = rings.flatMap(r => ((r.appear ?? 1) < 0.02 ? [] : ringStretches(r)))
  const shade = new Builder()
  const rows = 70
  for (let j = 0; j < rows; j++) {
    const lat = -Math.PI / 2 + ((j + 0.5) / rows) * Math.PI
    let open = false
    for (let i = 0; i <= 240; i++) {
      const v = dirOf(-Math.PI + (i / 240) * TAU, lat)
      let inside = false
      if (dot(v, sun) > 0.02) {
        const t = -v[1] / sun[1]
        if (t > 0) {
          const r = Math.hypot(v[0] + sun[0] * t, v[2] + sun[2] * t)
          inside = stretches.some(([a, b]) => r >= a && r <= b)
        }
      }
      if (inside) {
        shade.add(v)
        open = true
      } else if (open) {
        shade.end(j)
        open = false
      }
    }
    if (open) shade.end(j)
  }
  stroke(ctx, m, shade.build(), { a: look.a * 0.5, w: 0.7, c: look.c, prog: look.prog })
}

/** Ring bands and moon orbits in the equator plane, at their real radii; moons where the clock puts them. */
function drawOrbits(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, part: 'back' | 'front', time = 0) {
  const b = p.blueprint
  const grow = ease(look.prog)
  drawRings(ctx, b.rings as MorphRing[], m, look, part, grow)
  ;(b.moons as MorphMoon[]).forEach(moon => {
    const appear = moon.appear ?? 1
    const orbitFront = new Path2D(),
      orbitBack = new Path2D()
    let previous = -1
    for (let s = 0; s <= 180 * grow * appear; s++) {
      const a = (s / 180) * TAU
      m.equator(Math.cos(a) * moon.orbit, 0, Math.sin(a) * moon.orbit)
      const visible = PF > 0 ? 1 : 0
      const path = visible ? orbitFront : orbitBack
      if (visible !== previous) path.moveTo(PX, PY)
      else path.lineTo(PX, PY)
      previous = visible
    }
    ctx.setLineDash([2, 5])
    ctx.lineWidth = 0.8
    ctx.strokeStyle = rgba(look.c, look.a * (part === 'front' ? 0.5 : 0.14))
    ctx.stroke(part === 'front' ? orbitFront : orbitBack)
    ctx.setLineDash([])
    const size = ease(clamp01((grow - 0.6) / 0.4))
    if (size <= 0 || appear < 0.35) return
    // three.js places a moon at (cos a, 0, sin a) · orbit in the equator frame.
    const a = moon.phase + time * moon.speed
    m.equator(Math.cos(a) * moon.orbit, 0, Math.sin(a) * moon.orbit)
    if (PF < 0 || part === 'back') return
    const x = PX,
      y = PY
    m.equator(Math.cos(a) * moon.orbit + moon.radius, 0, Math.sin(a) * moon.orbit)
    const r = Math.max(3.5, Math.hypot(PX - x, PY - y) || 0) * clamp01((appear - 0.35) / 0.65) * size
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
    ctx.fillStyle = rgba(BG, 1)
    ctx.fill()
    ctx.strokeStyle = rgba(look.c, look.a * 0.95)
    ctx.lineWidth = 1
    ctx.stroke()
    const sv = sunView(m),
      sa = Math.atan2(-sv[1], sv[0])
    ctx.beginPath()
    ctx.arc(x, y, r, sa - 1.3, sa + 1.3)
    ctx.lineWidth = 1.8
    ctx.stroke()
  })
}

/**
 * The first step's globe answers kind and seed: a faint ghost of the world to
 * come (its coast, or a giant's band edges) and the sense of its spin.
 */
function drawGhost(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines
  // A change of kind swaps a solid world's coast for a giant's band edges (or back): draw whichever are here.
  stroke(ctx, m, L.coast, { a: look.a * 0.5, w: 0.85, c: INK, prog: look.prog })
  stroke(ctx, m, L.contours, { a: look.a * 0.22, w: 0.6, c: INK, prog: look.prog, tag: t => t === 3 || t === 5 })
  stroke(ctx, m, L.bandEdges, { a: look.a * 0.4, w: 0.7, c: INK, prog: look.prog, tag: t => t === 2 || t === 3 })
}
/** An arrow along the northern latitudes, the way the surface turns (longitude falls as the spin angle grows). */
function drawSpin(ctx: CanvasRenderingContext2D, m: GlobeMap, look: Look) {
  const view = applyT(m.m, [0, 0, 1])
  const centre = Math.atan2(view[2], view[0]),
    lat = 0.95
  const a = look.a * ease(look.prog)
  ctx.beginPath()
  let x0 = 0,
    y0 = 0,
    x1 = 0,
    y1 = 0,
    drawn = 0
  for (let s = 0; s <= 40; s++) {
    m.at(...dirOf(centre + 0.75 - (s / 40) * 1.5, lat), 0.02)
    if (PF <= 0) continue
    if (!drawn) ctx.moveTo(PX, PY)
    else ctx.lineTo(PX, PY)
    drawn++
    x0 = x1
    y0 = y1
    x1 = PX
    y1 = PY
  }
  if (drawn < 3) return
  ctx.strokeStyle = rgba(look.c, a * 0.9)
  ctx.lineWidth = 1.1
  ctx.stroke()
  const dx = x1 - x0,
    dy = y1 - y0,
    dl = Math.hypot(dx, dy) || 1
  ctx.beginPath()
  ctx.moveTo(x1 + (dx / dl) * 4, y1 + (dy / dl) * 4)
  ctx.lineTo(x1 - (dx / dl) * 4 - (dy / dl) * 3.5, y1 - (dy / dl) * 4 + (dx / dl) * 3.5)
  ctx.lineTo(x1 - (dx / dl) * 4 + (dy / dl) * 3.5, y1 - (dy / dl) * 4 - (dx / dl) * 3.5)
  ctx.closePath()
  ctx.fillStyle = rgba(look.c, a * 0.9)
  ctx.fill()
}

export function drawLayer(ctx: CanvasRenderingContext2D, id: LayerId, p: Prepared | undefined, m: Mapper, look: Look) {
  if (id === 'seed') {
    drawGraticule(ctx, m, look)
    if (look.focus && !look.sheet && p) drawGhost(ctx, p, m, look)
    if (look.focus && m instanceof GlobeMap) drawSpin(ctx, m, look)
    return
  }
  if (!p) return
  if (id === 'light') return drawLight(ctx, p, m, look)
  if (p.blueprint.body === 'solid')
    switch (id) {
      case 'plates':
        return drawPlates(ctx, p, m, look)
      case 'terrain':
        return drawTerrain(ctx, p, m, look)
      case 'climate':
        return drawClimate(ctx, p, m, look)
      case 'water':
        return drawWater(ctx, p, m, look)
      case 'air':
        return drawAir(ctx, p, m, look)
      case 'weather':
        return drawWeather(ctx, p, m, look)
    }
  else
    switch (id) {
      case 'bands':
        return drawBands(ctx, p, m, look)
      case 'flow':
        return drawFlow(ctx, p, m, look)
      case 'storms':
        return drawGasStorms(ctx, p, m, look)
    }
  if (id === 'orbit') drawOrbits(ctx, p, m, look, 'front')
}

/* ------------------------------------------------------- the plate (C) --- */

export type PlateOptions = {
  layers: LayerId[]
  /** Index of the active layer. */
  active: number
  /** Draw-in progress per layer (1 when settled). */
  progress: (index: number) => number
  t: number
  /** Overall alpha (fades for the reveal). */
  alpha: number
  /** Show the limb section. */
  section: boolean
  /** Draw everything, everything but the active layer, or only the active layer. */
  part?: 'all' | 'context' | 'focus'
  /** Every layer in the same grey: the finished drawing. */
  neutral?: boolean
  /** Screen angle of the limb section's middle (radians, y down). */
  sectionAngle?: number
  /** How much of the plate's own marks (disc outline, limb section) is drawn: 1 all, less while they draw back. */
  keep?: number
}

/** The whole stack on one globe: earlier layers grey and lighter with age, the active one in the accent. */
export function drawGlobe(ctx: CanvasRenderingContext2D, p: Prepared | undefined, m: GlobeMap | SheetMap, o: PlateOptions) {
  const d = m.disc()
  const part = o.part ?? 'all'
  const activeId = o.layers[o.active]
  const order: LayerId[] =
    p?.blueprint.body === 'gas'
      ? ['seed', 'bands', 'flow', 'storms', 'light', 'air', 'orbit']
      : ['seed', 'climate', 'terrain', 'plates', 'water', 'light', 'weather', 'air', 'orbit']
  const reached = (id: LayerId) => {
    const k = o.layers.indexOf(id)
    return k >= 0 && k <= o.active
  }
  /** Context draws every reached layer but the active one; focus draws only the active one. */
  const wanted = (id: LayerId) => reached(id) && (part === 'all' || (part === 'focus') === (id === activeId))
  const lookOf = (id: LayerId): Look => {
    const k = o.layers.indexOf(id)
    const age = o.active - k
    const focus = age === 0 && !o.neutral
    const weight = o.neutral ? 0.7 : focus ? 1 : age === 1 ? 0.62 : age === 2 ? 0.46 : 0.36
    const base = id === 'seed' ? 0.55 : 1
    return {
      c: focus ? ACC : INK,
      a: o.alpha * weight * base,
      prog: o.progress(k),
      t: o.t,
      focus,
      age: o.neutral ? 3 : age,
    }
  }
  const lightOn = reached('light') && p?.blueprint.body !== 'star'
  if (wanted('orbit') && p) drawOrbits(ctx, p, m, lookOf('orbit'), 'back')
  const keep = o.keep ?? 1
  if (d && part !== 'focus') {
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r, 0, TAU)
    const g = ctx.createRadialGradient(d.x - d.r * 0.4, d.y - d.r * 0.4, d.r * 0.1, d.x, d.y, d.r)
    g.addColorStop(0, rgba('31,31,33', o.alpha * keep))
    g.addColorStop(1, rgba('20,20,21', o.alpha * keep))
    ctx.fillStyle = g
    ctx.fill()
    if (p?.blueprint.body === 'star') {
      const b = p.blueprint
      const glow = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r * 1.35)
      glow.addColorStop(0, b.color)
      glow.addColorStop(0.74, b.color + '55')
      glow.addColorStop(
        0.741,
        b.color +
          Math.round(Math.min(b.corona, 3) * 70)
            .toString(16)
            .padStart(2, '0'),
      )
      glow.addColorStop(1, b.color + '00')
      ctx.save()
      ctx.globalAlpha = o.alpha * keep * Math.min(0.85, b.intensity * 0.42)
      ctx.fillStyle = glow
      ctx.fillRect(d.x - 1.35 * d.r, d.y - 1.35 * d.r, d.r * 2.7, d.r * 2.7)
      ctx.restore()
    }
  }
  LIT = lightOn ? m.sun : null
  for (const id of order) if (id !== 'orbit' && id !== 'air' && wanted(id)) drawLayer(ctx, id, p, m, lookOf(id))
  LIT = null
  if (wanted('orbit') && p && m instanceof GlobeMap) drawRingShadow(ctx, p.blueprint.rings as MorphRing[], m, lookOf('orbit'))
  if (d && part !== 'focus' && keep > 0) {
    // The outline draws back around the disc from the top.
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r, -Math.PI / 2, -Math.PI / 2 + TAU * keep)
    ctx.strokeStyle = rgba(INK, o.alpha * 0.85)
    ctx.lineWidth = 1.3
    ctx.stroke()
  }
  if (wanted('air') && p) drawAir(ctx, p, m, lookOf('air'))
  if (o.section && part !== 'focus' && p && m instanceof GlobeMap && keep > 0.02) limbSection(ctx, p, m, o)
  if (wanted('orbit') && p) drawOrbits(ctx, p, m, lookOf('orbit'), 'front')
}

/** The polar axis through the globe, past both poles. */
export function drawAxis(ctx: CanvasRenderingContext2D, m: GlobeMap, alpha: number, labelRight = Infinity, grow = 1) {
  if (grow <= 0) return
  const reach = 1.06 + 0.24 * grow
  m.equator(0, reach, 0)
  const x1 = PX,
    y1 = PY
  m.equator(0, 1.06, 0)
  const x1b = PX,
    y1b = PY
  m.equator(0, -1.06, 0)
  const x0b = PX,
    y0b = PY
  m.equator(0, -reach, 0)
  ctx.setLineDash([12, 4, 2, 4])
  ctx.strokeStyle = rgba(INK, alpha * 0.4)
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x1b, y1b)
  ctx.moveTo(x0b, y0b)
  ctx.lineTo(PX, PY)
  ctx.stroke()
  ctx.setLineDash([])
  const nx = x1 + (x1 - PX) * 0.035,
    ny = y1 + (y1 - PY) * 0.035
  if (nx < labelRight && grow > 0.5) label(ctx, 'N', nx, ny, INK, alpha * 0.75, 'center')
}

export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  c: string,
  a: number,
  align: CanvasTextAlign = 'left',
  font = MONO,
) {
  ctx.font = font
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillStyle = rgba(c, a)
  ctx.fillText(text, x, y)
}

/** The sunward limb as an exaggerated cross-section: real relief under its sea, the cloud deck and the air. */
function limbSection(ctx: CanvasRenderingContext2D, p: Prepared, m: GlobeMap, o: PlateOptions) {
  const reached = (id: LayerId) => {
    const k = o.layers.indexOf(id)
    return k >= 0 && k <= o.active
  }
  const colour = (id: LayerId) => (o.layers[o.active] === id ? ACC : INK)
  const d = m.disc()
  const N = 520,
    ex = d.r * 0.22
  // The section sits on the upper left, clear of the legend's leaders.
  const mid = o.sectionAngle ?? -2.4
  const span = 1.05 * (o.keep ?? 1)
  const a0 = mid - span,
    a1 = mid + span
  const fade = (theta: number) => ease(Math.min(theta - a0, a1 - theta) / (0.35 * (o.keep ?? 1)))
  const at = (theta: number): V3 => applyT(m.m, [Math.cos(theta), -Math.sin(theta), 0])
  const b = p.blueprint
  ctx.save()
  ctx.globalAlpha = o.alpha
  if (b.body === 'solid') {
    if (reached('terrain')) {
      // Height above the sea from the fields the coast is traced from, so the section moves with a morph.
      const f = p.fields?.body === 'solid' ? p.fields : undefined
      const coast: BlueprintGrid | undefined = f && { width: COAST_W, height: COAST_H, channels: 1, data: f.coast }
      const above = (v: V3) => (coast ? sampleGrid(coast, v) : sampleGrid(b.height, v) - b.seaLevel)
      const line = new Path2D(),
        land = new Path2D(),
        water = new Path2D()
      let first = true
      for (let s = 0; s <= N; s++) {
        const th = a0 + ((a1 - a0) * s) / N
        const e = above(at(th))
        const r = d.r + e * ex * (e > 0 ? 0.4 : 0.35)
        const f = fade(th)
        const x = d.x + Math.cos(th) * r,
          y = d.y + Math.sin(th) * r
        if (f <= 0.02) {
          first = true
          continue
        }
        if (first) line.moveTo(x, y)
        else line.lineTo(x, y)
        first = false
        if (s % 2) continue
        if (e > 0) {
          land.moveTo(d.x + Math.cos(th) * d.r, d.y + Math.sin(th) * d.r)
          land.lineTo(d.x + Math.cos(th + 0.004) * r, d.y + Math.sin(th + 0.004) * r)
        } else if (reached('water')) {
          water.moveTo(d.x + Math.cos(th) * r, d.y + Math.sin(th) * r)
          water.lineTo(d.x + Math.cos(th) * d.r, d.y + Math.sin(th) * d.r)
        }
      }
      ctx.strokeStyle = rgba(colour('terrain'), 0.45)
      ctx.lineWidth = 0.6
      ctx.stroke(land)
      if (reached('water')) {
        ctx.strokeStyle = rgba(colour('water'), b.world.liquid === 'tar' ? 0.5 : 0.3)
        ctx.stroke(water)
      }
      ctx.strokeStyle = rgba(colour('terrain'), 0.9)
      ctx.lineWidth = 1.05
      ctx.stroke(line)
    }
    if (reached('weather')) {
      // The cloud deck: a shell whose dashes close up with cloud cover, thickened under each storm.
      const rC = d.r + ex * 0.42
      const cover = clamp01(b.weather.cloudCover)
      ctx.beginPath()
      ctx.arc(d.x, d.y, rC, a0 + 0.2, a1 - 0.2)
      ctx.setLineDash([2 + cover * 10, 7 - cover * 5])
      ctx.strokeStyle = rgba(colour('weather'), 0.55)
      ctx.lineWidth = 0.9
      ctx.stroke()
      ctx.setLineDash([])
      const tops = new Path2D()
      for (let s = 0; s <= N; s += 2) {
        const th = a0 + ((a1 - a0) * s) / N
        const v = at(th)
        let thick = 0
        for (const storm of b.weather.storms) {
          const c = dot(v, storm.centre as V3)
          const angle = Math.acos(Math.max(-1, Math.min(1, c)))
          thick = Math.max(thick, clamp01(1 - angle / (storm.radius * 1.6)) * storm.strength)
        }
        if (thick <= 0.02 || fade(th) < 0.1) continue
        tops.moveTo(d.x + Math.cos(th) * (rC - thick * ex * 0.12), d.y + Math.sin(th) * (rC - thick * ex * 0.12))
        tops.lineTo(d.x + Math.cos(th) * (rC + thick * ex * 0.35), d.y + Math.sin(th) * (rC + thick * ex * 0.35))
      }
      ctx.strokeStyle = rgba(colour('weather'), 0.75)
      ctx.lineWidth = 0.8
      ctx.stroke(tops)
    }
  } else if (b.body === 'gas' && reached('bands')) {
    const line = new Path2D()
    for (let s = 0; s <= N; s++) {
      const th = a0 + ((a1 - a0) * s) / N
      const l = sampleGrid(b.brightness, at(th))
      const r = d.r + (l - 0.5) * ex * 0.2 + ex * 0.05
      const x = d.x + Math.cos(th) * r,
        y = d.y + Math.sin(th) * r
      if (s === 0) line.moveTo(x, y)
      else line.lineTo(x, y)
    }
    ctx.strokeStyle = rgba(colour('bands'), 0.8)
    ctx.lineWidth = 1
    ctx.stroke(line)
  }
  // Scale ticks at the end of the section, once it has something to measure.
  if (!(b.body === 'solid' ? reached('terrain') : reached('bands'))) {
    ctx.restore()
    return
  }
  ctx.strokeStyle = rgba(INK, 0.4)
  ctx.lineWidth = 0.8
  ctx.beginPath()
  for (let k = 0; k <= 4; k++) {
    const th = a1 + 0.06,
      r = d.r + (ex * k) / 4
    ctx.moveTo(d.x + Math.cos(th) * r, d.y + Math.sin(th) * r)
    ctx.lineTo(d.x + Math.cos(th + (k % 2 ? 0.012 : 0.022)) * r, d.y + Math.sin(th + (k % 2 ? 0.012 : 0.022)) * r)
  }
  ctx.stroke()
  ctx.restore()
}

/* ------------------------------------------------------------ callouts --- */

/** Candidate anchor points for a layer's callout, as planet directions (or equator-frame points for orbits). */
export function anchorsOf(id: LayerId, p: Prepared | undefined, m: GlobeMap): { v: V3; equator?: boolean; limb?: boolean }[] {
  if (id === 'seed' || !p) {
    const out: { v: V3 }[] = []
    for (let lon = -180; lon < 180; lon += 30)
      for (const lat of [-30, 0, 30]) out.push({ v: dirOf((lon * Math.PI) / 180, (lat * Math.PI) / 180) })
    return out
  }
  const b = p.blueprint
  const ends = (l: Lines | undefined, filter: (i: number) => boolean = () => true) => {
    const out: { v: V3 }[] = []
    if (!l) return out
    const step = Math.max(1, Math.floor(l.count / 160))
    for (let i = 0; i < l.count; i += step) {
      if (!filter(i)) continue
      const j = Math.floor((l.starts[i] + l.starts[i + 1] - 1) / 2)
      out.push({ v: [l.xyz[j * 3], l.xyz[j * 3 + 1], l.xyz[j * 3 + 2]] })
    }
    return out
  }
  switch (id) {
    case 'plates':
      if (b.body !== 'solid') return []
      return Array.from({ length: b.plates.count }, (_, k) => ({
        v: [b.plates.centre[k * 3], b.plates.centre[k * 3 + 1], b.plates.centre[k * 3 + 2]] as V3,
      }))
    case 'terrain':
      return p.summits.slice(0, 80).map(([lon, lat]) => ({ v: dirOf(lon, lat) }))
    case 'climate': {
      const largest = Object.entries(p.hatches).sort((a, c) => c[1].count - a[1].count)
      return largest.slice(0, 3).flatMap(([, l]) => ends(l))
    }
    case 'water': {
      const l = p.lines.rivers
      return ends(l, i => l.values[l.starts[i + 1] - 1] > 0.4).map(({ v }) => ({ v }))
    }
    case 'light':
      return Array.from({ length: 24 }, (_, k) => ({ v: dirOf((k / 24) * TAU, 0) }))
    case 'air': {
      // Points on the limb, sunward first: the air shows best there.
      const sv = apply(m.m, m.sun),
        a0 = Math.atan2(sv[1], sv[0])
      return Array.from({ length: 24 }, (_, k) => {
        const a = a0 + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 12
        return { v: applyT(m.m, [Math.cos(a), Math.sin(a), 0.02]), limb: true }
      })
    }
    case 'weather':
      return b.body === 'solid' ? b.weather.storms.map(s => ({ v: [...s.centre] as V3 })) : []
    case 'bands':
      return ends(p.lines.bandEdges)
    case 'flow':
      return ends(p.lines.flow)
    case 'storms':
      return b.body === 'gas' ? b.storms.map(s => ({ v: [...s.centre] as V3 })) : []
    case 'orbit':
      return b.moons.map(moon => ({ v: [Math.cos(moon.phase) * moon.orbit, 0, Math.sin(moon.phase) * moon.orbit] as V3, equator: true }))
  }
  return []
}

type Segment = [number, number, number, number]
function crosses(a: Segment, b: Segment) {
  const side = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)
  const d1 = side(a[0], a[1], a[2], a[3], b[0], b[1]),
    d2 = side(a[0], a[1], a[2], a[3], b[2], b[3]),
    d3 = side(b[0], b[1], b[2], b[3], a[0], a[1]),
    d4 = side(b[0], b[1], b[2], b[3], a[2], a[3])
  return d1 * d2 < 0 && d3 * d4 < 0
}

/** `pick` is the candidate the leader took; `hold` falls from 1 to 0 as a kept anchor nears the limb. */
export type Leader = { index: number; ax: number; ay: number; ex: number; ey: number; rowY: number; pick: number; hold: number }
/** Where a new anchor may be at most (in radii from the centre), and how far a kept one may ride on. */
const ANCHOR_REACH = 0.88,
  ANCHOR_KEPT = 0.97
/** How much better (in the placement score) another anchor must be before a row gives up the one it has. */
const ANCHOR_STICK = 60
type Anchor = ReturnType<typeof anchorsOf>[number]
/** Puts a candidate anchor on screen (PX, PY) and says whether it faces the viewer. */
function seen(c: Anchor, p: Prepared | undefined, m: GlobeMap) {
  if (c.equator) m.equator(...c.v)
  else m.at(c.v[0], c.v[1], c.v[2], c.limb ? (p?.blueprint.air.scaleHeight ?? 0.01) * 1.8 : 0)
  return PF > 0
}
/**
 * The leader from a row to one given candidate, wherever on the near side that is and whatever it
 * crosses: for drawing back a leader its row has given up.
 */
export function leaderTo(
  row: { index: number; id: LayerId; y: number; x?: number },
  pick: number,
  p: Prepared | undefined,
  m: GlobeMap,
  legendX: number,
): Leader | undefined {
  const c = anchorsOf(row.id, p, m)[pick]
  if (!c || !seen(c, p, m)) return undefined
  return { index: row.index, ax: PX, ay: PY, ex: row.x ?? legendX - 8, ey: row.y, rowY: row.y, pick, hold: 1 }
}
/**
 * Leaders from anchors on the globe to legend rows, placed in layer order so
 * that no two cross: each layer takes the visible candidate nearest its row's
 * height, away from the limb and from other anchors, whose leader crosses
 * none placed before it. A layer with no such candidate gets no leader.
 * On a turning globe a row keeps the candidate it has (`kept`, by row index)
 * until another is clearly better placed, and rides with it almost to the limb.
 */
export function placeLeaders(
  rows: { index: number; id: LayerId; y: number; x?: number }[],
  p: Prepared | undefined,
  m: GlobeMap,
  legendX: number,
  kept?: (index: number) => number | undefined,
): Leader[] {
  const placed: Leader[] = []
  const d = m.disc()
  for (const row of rows) {
    const candidates = anchorsOf(row.id, p, m)
    let best: Leader | undefined,
      bestScore = Infinity
    const mine = kept?.(row.index)
    for (const [pick, c] of candidates.entries()) {
      if (!seen(c, p, m)) continue
      const ax = PX,
        ay = PY
      const radial = Math.hypot(ax - d.x, ay - d.y) / d.r
      const rides = !c.equator && !c.limb
      if (rides && radial > (pick === mine ? ANCHOR_KEPT : ANCHOR_REACH)) continue
      const ex = row.x ?? legendX - 8,
        ey = row.y
      const segment: Segment = [ax, ay, ex, ey]
      if (placed.some(l => crosses(segment, [l.ax, l.ay, l.ex, l.ey]))) continue
      if (placed.some(l => Math.hypot(l.ax - ax, l.ay - ay) < 26)) continue
      // Prefer level leaders on the legend's side of the globe, clear of the limb.
      const score =
        Math.abs(ay - ey) * 1.2 +
        Math.abs(ex - ax) * 0.15 +
        Math.max(0, (ex > d.x ? 1 : -1) * (d.x - ax)) * 0.5 +
        radial * 40 -
        (pick === mine ? ANCHOR_STICK : 0)
      if (score < bestScore) {
        bestScore = score
        const hold = rides ? clamp01((ANCHOR_KEPT - radial) / (ANCHOR_KEPT - ANCHOR_REACH)) : 1
        best = { index: row.index, ax, ay, ex, ey, rowY: row.y, pick, hold }
      }
    }
    if (best) placed.push(best)
  }
  return placed
}

/* ------------------------------------------------------ the sheets (B) --- */

export function sheetFrame(ctx: CanvasRenderingContext2D, m: SheetMap, c: string, a: number, fill: number, drawn = 1) {
  if (drawn <= 0) return
  const path = new Path2D()
  const e = Math.PI - 1e-3,
    pole = Math.PI / 2
  const points: [number, number][] = []
  let length = 0,
    lx = 0,
    ly = 0
  for (let s = 0; s <= 48; s++) points.push([-e + (2 * e * s) / 48, -pole])
  for (let s = 0; s <= 24; s++) points.push([e, -pole + (2 * pole * s) / 24])
  for (let s = 0; s <= 48; s++) points.push([e - (2 * e * s) / 48, pole])
  for (let s = 0; s <= 24; s++) points.push([-e, pole - (2 * pole * s) / 24])
  points.forEach(([l, q], i) => {
    m.emit(l, q, 0)
    if (i === 0) path.moveTo(PX, PY)
    else {
      path.lineTo(PX, PY)
      length += Math.hypot(PX - lx, PY - ly)
    }
    lx = PX
    ly = PY
  })
  path.closePath()
  if (fill > 0) {
    ctx.fillStyle = rgba('24,24,26', fill)
    ctx.fill(path)
  }
  ctx.strokeStyle = rgba(c, a * 0.55)
  ctx.lineWidth = 0.9
  // While it draws in, the outline runs from the near left corner around the sheet.
  if (drawn < 1) ctx.setLineDash([length * drawn, length + 1])
  ctx.stroke(path)
  ctx.setLineDash([])
  if (drawn < 1) return
  // Corner ticks.
  ctx.strokeStyle = rgba(c, a * 0.9)
  ctx.lineWidth = 1
  for (const [l, q] of [
    [-e, -pole],
    [e, -pole],
    [e, pole],
    [-e, pole],
  ]) {
    m.emit(l, q, 0)
    const x = PX,
      y = PY
    m.emit(l * 0.95, q, 0)
    const dx = PX - x,
      dy = PY - y
    m.emit(l, q * 0.88, 0)
    ctx.beginPath()
    ctx.moveTo(x + dx * 0.7, y + dy * 0.7)
    ctx.lineTo(x, y)
    ctx.lineTo(x + (PX - x) * 0.7, y + (PY - y) * 0.7)
    ctx.stroke()
  }
}
/** A sheet's label anchor: its left edge, a little above the near corner. */
export function sheetLabelPoint(m: SheetMap) {
  m.emit(Math.PI - 1e-3, -1.25, 0)
  return [PX, PY] as const
}

/** The air on a flat sheet: air is everywhere, so an even stipple whose density follows the air's, and its falloff with height drawn as a profile. */
function drawAirSheet(ctx: CanvasRenderingContext2D, p: Prepared, m: SheetMap, look: Look) {
  const density = Math.min(2, p.blueprint.air.density)
  const path = new Path2D()
  const rows = 16,
    columns = Math.round(36 + density * 22)
  for (let j = 0; j < rows; j++) {
    const phi = -Math.PI / 2 + ((j + 0.5) / rows) * Math.PI
    for (let i = 0; i < columns * ease(look.prog); i++) {
      const jitter = ((i * 7919 + j * 104729) % 97) / 97
      m.emit(-Math.PI + ((i + jitter) / columns) * TAU, phi, 0)
      path.moveTo(PX + 0.65, PY)
      path.arc(PX, PY, 0.65, 0, TAU)
    }
  }
  ctx.fillStyle = rgba(look.c, look.a * 0.55)
  ctx.fill(path)
  // Profile along the near edge: density falling e-fold per scale height.
  const profile = new Path2D()
  for (let s = 0; s <= 40; s++) {
    const h = s / 40
    m.emit(-Math.PI + 0.25 + Math.exp(-h * 3) * 1.1 * Math.min(1.4, density), -Math.PI / 2 + 0.12 + h * 1.1, 0)
    if (s === 0) profile.moveTo(PX, PY)
    else profile.lineTo(PX, PY)
  }
  ctx.strokeStyle = rgba(look.c, look.a * 0.85)
  ctx.lineWidth = 1
  ctx.stroke(profile)
}
/** Light on a flat sheet: the terminator's real curve on the map, the night hatched. */
function drawLightSheet(ctx: CanvasRenderingContext2D, p: Prepared, m: SheetMap, look: Look) {
  drawLight(ctx, p, m, look)
}
/** Moons and rings on a flat sheet: the equator plane seen from above at true radii. */
function drawOrbitSheet(ctx: CanvasRenderingContext2D, p: Prepared, m: SheetMap, look: Look) {
  const b = p.blueprint
  const outer = Math.max(1.2, ...b.moons.map(moon => moon.orbit + moon.radius), ...b.rings.map(r => r.outer))
  const scale = (Math.PI / 2 - 0.15) / outer
  const grow = ease(look.prog)
  if (grow <= 0) return
  const circle = (radius: number, dash?: number[], alpha = 0.6, width = 0.7) => {
    const path = new Path2D()
    for (let s = 0; s <= Math.round(120 * grow); s++) {
      const a = (s / 120) * TAU
      m.emit(Math.cos(a) * radius * scale, Math.sin(a) * radius * scale, 0)
      if (s === 0) path.moveTo(PX, PY)
      else path.lineTo(PX, PY)
    }
    if (dash) ctx.setLineDash(dash)
    ctx.strokeStyle = rgba(look.c, look.a * alpha)
    ctx.lineWidth = width
    ctx.stroke(path)
    ctx.setLineDash([])
  }
  circle(1, undefined, 0.85, 1)
  for (const ring of b.rings) {
    const lines = Math.max(3, Math.round((ring.outer - ring.inner) * 14))
    for (let k = 0; k <= lines; k++)
      circle(ring.inner + ((ring.outer - ring.inner) * k) / lines, undefined, 0.35 * Math.max(0.4, ring.opacity))
  }
  for (const moon of b.moons) {
    circle(moon.orbit, [2, 4], 0.5, 0.8)
    m.emit(Math.cos(moon.phase) * moon.orbit * scale, Math.sin(moon.phase) * moon.orbit * scale, 0)
    const size = ease(clamp01((grow - 0.6) / 0.4))
    if (size <= 0) continue
    ctx.beginPath()
    ctx.arc(PX, PY, 3.5 * size, 0, TAU)
    ctx.fillStyle = rgba(BG, 1)
    ctx.fill()
    ctx.strokeStyle = rgba(look.c, look.a * 0.95)
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

/** One layer on its flat sheet. */
export function drawSheetLayer(ctx: CanvasRenderingContext2D, id: LayerId, p: Prepared | undefined, m: SheetMap, look: Look) {
  const sheetLook = { ...look, sheet: true }
  if (id === 'seed') return stroke(ctx, m, GRATICULE, { a: look.a * 0.45, w: 0.6, c: look.c, prog: look.prog })
  if (!p) return
  if (id === 'air') return drawAirSheet(ctx, p, m, sheetLook)
  if (id === 'light') return drawLightSheet(ctx, p, m, sheetLook)
  if (id === 'orbit') return drawOrbitSheet(ctx, p, m, sheetLook)
  // Context for sparse sheets: the coastline faintly, so each still reads as this world.
  if (p.blueprint.body === 'solid' && (id === 'weather' || id === 'climate'))
    stroke(ctx, m, p.lines.coast, { a: look.a * 0.25, w: 0.6, c: INK })
  drawLayer(ctx, id, p, m, { ...sheetLook, focus: true, age: 0 })
}
