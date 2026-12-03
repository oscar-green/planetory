import { BIOMES, sampleGrid, type Blueprint, type Polylines, type SolidBlueprint } from 'planetory'
import type { Art, SolidArt } from './art.js'
import type { Fields } from './fields.js'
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
 * Polylines with their directions. Morph frames trace lines that are drawn
 * `whole` (draw-in progress does not apply), cross-faded with a settled
 * `twin` by `fade` (1 shows only these lines).
 */
export type Lines = Polylines & { xyz: Float32Array; count: number; whole?: boolean; fade?: number; twin?: Lines }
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
  PL = 0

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

export function stroke(ctx: CanvasRenderingContext2D, m: Mapper, l: Lines | undefined, o: StrokeOptions) {
  if (!l || o.a <= 0.002) return
  if (l.twin && l.fade !== undefined && l.fade < 1) {
    stroke(ctx, m, l.twin, { ...o, a: o.a * (1 - l.fade) })
    o = { ...o, a: o.a * l.fade }
    if (o.a <= 0.002) return
  }
  const h = o.h ?? 0,
    prog = l.whole ? 1 : (o.prog ?? 1)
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
    if (prog < 1) {
      n = Math.floor(n * clamp01(prog * 1.7 - (i / Math.max(1, l.count)) * 0.7))
      if (n < 2) continue
    }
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
  /** The fields its lines are traced from, for morphs. */
  fields?: Fields
  lines: Record<string, Lines>
  hatches: Record<string, Lines>
  /** Sorted summits, highest first: longitude, latitude, altitude. */
  summits: number[][]
}
export function prepare(blueprint: Blueprint, art: Art, fields?: Fields): Prepared {
  const lines: Record<string, Lines> = {}
  const hatches: Record<string, Lines> = {}
  let summits: number[][] = []
  if (blueprint.body === 'solid' && art.body === 'solid') {
    Object.assign(lines, {
      coast: prep(blueprint.coastline),
      plates: prep(blueprint.plates.outlines),
      rivers: prep(blueprint.drainage.rivers),
      lakes: prep(blueprint.drainage.lakes),
      contours: prep(art.contours),
      bathymetry: prep(art.bathymetry),
      isotherms: prep(art.isotherms),
      regions: prep(art.regions),
      waterlines: prep(art.waterlines),
      wind: prep(art.wind),
      storms: prep(art.storms),
    })
    for (const [name, l] of Object.entries(art.hatches)) hatches[name] = prep(l)
    for (let i = 0; i < art.peaks.length; i += 3) summits.push([art.peaks[i], art.peaks[i + 1], art.peaks[i + 2]])
    summits = summits.sort((a, b) => b[2] - a[2])
  } else if (art.body === 'gas') {
    Object.assign(lines, { bandEdges: prep(art.bandEdges), belts: prep(art.belts), flow: prep(art.flow), storms: prep(art.storms) })
  }
  return { blueprint, art, fields, lines, hatches, summits }
}

/** How a layer is drawn now: colour, alpha, draw-in progress, clock, and whether it is the focus or only context. */
/** `ghost` is the first step's ghost's own progress, while a new world morphs in under a still graticule. */
export type Look = { c: string; a: number; prog: number; t: number; focus: boolean; age: number; sheet?: boolean; ghost?: number }

const solid = (p: Prepared) => p.blueprint as SolidBlueprint
const solidArt = (p: Prepared) => p.art as SolidArt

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
function drawPlates(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, l = p.lines.plates) {
  if (l.twin && l.fade !== undefined && l.fade < 1) {
    drawPlates(ctx, p, m, { ...look, a: look.a * (1 - l.fade) }, l.twin)
    look = { ...look, a: look.a * l.fade }
  }
  const b = solid(p),
    plates = b.plates
  const drift = look.focus && !look.sheet && !l.whole ? (1 - ease(look.prog)) * 0.3 : 0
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
    for (let j = l.starts[i]; j < l.starts[i + 1]; j++) {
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
  const p2 = ease(look.prog)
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
    // Continental plates: a solid dot; oceanic: an open ring.
    m.at(...c, 0)
    ctx.beginPath()
    ctx.arc(PX, PY, 2.3, 0, TAU)
    if (plates.continental[k]) {
      ctx.fill()
    } else {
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
  ctx.fillStyle = rgba(look.c, look.a * ease(look.prog))
  for (const [lon, lat] of p.summits.slice(0, 16)) {
    m.at(...dirOf(lon, lat), 0)
    if (PF <= 0) continue
    ctx.beginPath()
    ctx.moveTo(PX, PY - 3.6)
    ctx.lineTo(PX + 3.1, PY + 2.1)
    ctx.lineTo(PX - 3.1, PY + 2.1)
    ctx.closePath()
    ctx.fill()
  }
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
    stroke(ctx, m, l, { a: look.a * s.a * fade, w: s.w, c: look.c, prog: look.prog, dash: s.dash })
  }
  stroke(ctx, m, p.lines.isotherms, { a: look.a * (look.focus ? 0.6 : 0.3), w: 0.8, c: look.c, prog: look.prog, dash: [7, 4, 1, 4] })
}

function drawWater(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look) {
  const L = p.lines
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
  if (look.focus && !look.sheet && m instanceof GlobeMap) sunMarker(ctx, m, look)
  if (p.blueprint.body !== 'solid' || look.sheet || !look.focus) return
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

/** Where the sun is: a small sun outside the limb with parallel rays toward the planet. */
function sunMarker(ctx: CanvasRenderingContext2D, m: GlobeMap, look: Look) {
  const sv = apply(m.m, m.sun)
  const flat = Math.hypot(sv[0], sv[1])
  if (flat < 0.15) return
  const ux = sv[0] / flat,
    uy = -sv[1] / flat
  const a = look.a * ease(look.prog)
  const x = m.cx + ux * m.r * 1.32,
    y = m.cy + uy * m.r * 1.32
  ctx.strokeStyle = rgba(look.c, a)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(x, y, 6, 0, TAU)
  ctx.stroke()
  ctx.beginPath()
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * TAU
    ctx.moveTo(x + Math.cos(t) * 9, y + Math.sin(t) * 9)
    ctx.lineTo(x + Math.cos(t) * 12, y + Math.sin(t) * 12)
  }
  ctx.stroke()
  // Rays: three parallels from the sun's side, stopping short of the limb.
  ctx.setLineDash([4, 4])
  ctx.strokeStyle = rgba(look.c, a * 0.6)
  ctx.beginPath()
  for (const off of [-0.45, 0, 0.45]) {
    const px = -uy * off * m.r,
      py = ux * off * m.r
    const reach = Math.sqrt(Math.max(0, 1 - off * off)) * m.r + 10
    ctx.moveTo(m.cx + px + ux * m.r * 1.18, m.cy + py + uy * m.r * 1.18)
    ctx.lineTo(m.cx + px + ux * reach, m.cy + py + uy * reach)
  }
  ctx.stroke()
  ctx.setLineDash([])
  label(ctx, 'SUN', x, y + 22, look.c, a * 0.85, 'center')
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

/** Ring bands and moon orbits in the equator plane, at their real radii; moons where the clock puts them. */
function drawOrbits(ctx: CanvasRenderingContext2D, p: Prepared, m: Mapper, look: Look, part: 'back' | 'front', time = 0) {
  const b = p.blueprint
  const grow = ease(look.prog)
  const front = new Path2D(),
    back = new Path2D()
  const circle = (radius: number, fraction = 1, path?: Path2D) => {
    let previous = -1
    const steps = 180
    for (let s = 0; s <= steps * fraction; s++) {
      const a = (s / steps) * TAU
      m.equator(Math.cos(a) * radius, 0, Math.sin(a) * radius)
      const visible = PF > 0 ? 1 : 0
      const target = path ?? (visible ? front : back)
      if (visible !== previous || (path && !visible)) target.moveTo(PX, PY)
      else target.lineTo(PX, PY)
      previous = visible
    }
  }
  for (const ring of b.rings as MorphRing[]) {
    // A band on its way in grows out from its inner edge.
    const appear = ring.appear ?? 1
    if (appear < 0.02) continue
    const span = ring.outer - ring.inner
    const lines = Math.max(4, Math.round(span * 26))
    for (let k = 0; k <= lines; k++) {
      const across = k / lines
      if (across > appear + 1e-6) break
      if (ring.gaps.some(g => Math.abs(across - g.centre) < g.width * 0.6 && g.depth > 0.5)) continue
      circle(ring.inner + span * across, grow)
    }
  }
  ctx.lineWidth = 0.6
  const ringAlpha = Math.max(
    0.35,
    Math.min(
      1,
      b.rings.reduce((a, r) => Math.max(a, r.opacity), 0),
    ),
  )
  if (part === 'back') {
    ctx.strokeStyle = rgba(look.c, look.a * 0.2 * ringAlpha)
    ctx.stroke(back)
  } else {
    ctx.strokeStyle = rgba(look.c, look.a * 0.55 * ringAlpha)
    ctx.stroke(front)
  }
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
    if (grow < 0.98 || appear < 0.35) return
    // three.js places a moon at (cos a, 0, sin a) · orbit in the equator frame.
    const a = moon.phase + time * moon.speed
    m.equator(Math.cos(a) * moon.orbit, 0, Math.sin(a) * moon.orbit)
    if (PF < 0 || part === 'back') return
    const x = PX,
      y = PY
    m.equator(Math.cos(a) * moon.orbit + moon.radius, 0, Math.sin(a) * moon.orbit)
    const r = Math.max(3.5, Math.hypot(PX - x, PY - y) || 0) * clamp01((appear - 0.35) / 0.65)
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
  look = { ...look, prog: look.ghost ?? look.prog }
  if (p.blueprint.body === 'solid') {
    stroke(ctx, m, L.coast, { a: look.a * 0.5, w: 0.85, c: INK, prog: look.prog })
    stroke(ctx, m, L.contours, { a: look.a * 0.22, w: 0.6, c: INK, prog: look.prog, tag: t => t === 3 || t === 5 })
  } else stroke(ctx, m, L.bandEdges, { a: look.a * 0.4, w: 0.7, c: INK, prog: look.prog, tag: t => t === 2 || t === 3 })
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
      case 'light':
        return drawLight(ctx, p, m, look)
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
  /** Progress of the first step's ghost while a new world morphs in. */
  ghost?: number
}

/** The whole stack on one globe: earlier layers grey and lighter with age, the active one in the accent. */
export function drawGlobe(ctx: CanvasRenderingContext2D, p: Prepared | undefined, m: GlobeMap | SheetMap, o: PlateOptions) {
  const d = m.disc()
  const part = o.part ?? 'all'
  const activeId = o.layers[o.active]
  const order: LayerId[] =
    p?.blueprint.body === 'gas'
      ? ['seed', 'bands', 'flow', 'storms', 'air', 'orbit']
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
      ghost: o.ghost,
    }
  }
  const lightOn = reached('light') && p?.blueprint.body === 'solid'
  if (wanted('orbit') && p) drawOrbits(ctx, p, m, lookOf('orbit'), 'back')
  if (d && part !== 'focus') {
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r, 0, TAU)
    const g = ctx.createRadialGradient(d.x - d.r * 0.4, d.y - d.r * 0.4, d.r * 0.1, d.x, d.y, d.r)
    g.addColorStop(0, rgba('31,31,33', o.alpha))
    g.addColorStop(1, rgba('20,20,21', o.alpha))
    ctx.fillStyle = g
    ctx.fill()
  }
  LIT = lightOn ? m.sun : null
  for (const id of order) if (id !== 'orbit' && id !== 'air' && wanted(id)) drawLayer(ctx, id, p, m, lookOf(id))
  LIT = null
  if (d && part !== 'focus') {
    ctx.beginPath()
    ctx.arc(d.x, d.y, d.r, 0, TAU)
    ctx.strokeStyle = rgba(INK, o.alpha * 0.85)
    ctx.lineWidth = 1.3
    ctx.stroke()
  }
  if (wanted('air') && p) drawAir(ctx, p, m, lookOf('air'))
  if (o.section && part !== 'focus' && p && m instanceof GlobeMap) limbSection(ctx, p, m, o)
  if (wanted('orbit') && p) drawOrbits(ctx, p, m, lookOf('orbit'), 'front')
}

/** The polar axis through the globe, past both poles. */
export function drawAxis(ctx: CanvasRenderingContext2D, m: GlobeMap, alpha: number, labelRight = Infinity) {
  m.equator(0, 1.3, 0)
  const x1 = PX,
    y1 = PY
  m.equator(0, 1.06, 0)
  const x1b = PX,
    y1b = PY
  m.equator(0, -1.06, 0)
  const x0b = PX,
    y0b = PY
  m.equator(0, -1.3, 0)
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
  if (nx < labelRight) label(ctx, 'N', nx, ny, INK, alpha * 0.75, 'center')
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
  const a0 = mid - 1.05,
    a1 = mid + 1.05
  const fade = (theta: number) => ease(Math.min(theta - a0, a1 - theta) / 0.35)
  const at = (theta: number): V3 => applyT(m.m, [Math.cos(theta), -Math.sin(theta), 0])
  const b = p.blueprint
  ctx.save()
  ctx.globalAlpha = o.alpha
  if (b.body === 'solid') {
    if (reached('terrain')) {
      const sea = b.seaLevel
      const line = new Path2D(),
        land = new Path2D(),
        water = new Path2D()
      let first = true
      for (let s = 0; s <= N; s++) {
        const th = a0 + ((a1 - a0) * s) / N
        const e = sampleGrid(b.height, at(th))
        const r = d.r + (e - sea) * ex * (e > sea ? 1 : 0.35)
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
        if (e > sea) {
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
  } else if (reached('bands')) {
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
    case 'light': {
      const out: { v: V3 }[] = []
      const sun = m.sun,
        u = norm(cross(sun, [0, 1, 0])),
        w = cross(sun, u)
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * TAU
        out.push({
          v: norm([
            u[0] * Math.cos(a) + w[0] * Math.sin(a),
            u[1] * Math.cos(a) + w[1] * Math.sin(a),
            u[2] * Math.cos(a) + w[2] * Math.sin(a),
          ]),
        })
      }
      return out
    }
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

export type Leader = { index: number; ax: number; ay: number; ex: number; ey: number; rowY: number }
/**
 * Leaders from anchors on the globe to legend rows, placed in layer order so
 * that no two cross: each layer takes the visible candidate nearest its row's
 * height, away from the limb and from other anchors, whose leader crosses
 * none placed before it. A layer with no such candidate gets no leader.
 */
export function placeLeaders(
  rows: { index: number; id: LayerId; y: number; x?: number }[],
  p: Prepared | undefined,
  m: GlobeMap,
  legendX: number,
): Leader[] {
  const placed: Leader[] = []
  const d = m.disc()
  for (const row of rows) {
    const candidates = anchorsOf(row.id, p, m)
    let best: Leader | undefined,
      bestScore = Infinity
    for (const c of candidates) {
      if (c.equator) m.equator(...c.v)
      else m.at(c.v[0], c.v[1], c.v[2], c.limb ? (p?.blueprint.air.scaleHeight ?? 0.01) * 1.8 : 0)
      if (PF <= 0) continue
      const ax = PX,
        ay = PY
      const radial = Math.hypot(ax - d.x, ay - d.y) / d.r
      if (!c.equator && !c.limb && radial > 0.88) continue
      const ex = row.x ?? legendX - 8,
        ey = row.y
      const segment: Segment = [ax, ay, ex, ey]
      if (placed.some(l => crosses(segment, [l.ax, l.ay, l.ex, l.ey]))) continue
      if (placed.some(l => Math.hypot(l.ax - ax, l.ay - ay) < 26)) continue
      // Prefer level leaders on the legend's side of the globe, clear of the limb.
      const score = Math.abs(ay - ey) * 1.2 + Math.abs(ex - ax) * 0.15 + Math.max(0, (ex > d.x ? 1 : -1) * (d.x - ax)) * 0.5 + radial * 40
      if (score < bestScore) {
        bestScore = score
        best = { index: row.index, ax, ay, ex, ey, rowY: row.y }
      }
    }
    if (best) placed.push(best)
  }
  return placed
}

/* ------------------------------------------------------ the sheets (B) --- */

export function sheetFrame(ctx: CanvasRenderingContext2D, m: SheetMap, c: string, a: number, fill: number) {
  const path = new Path2D()
  const e = Math.PI - 1e-3,
    pole = Math.PI / 2
  const points: [number, number][] = []
  for (let s = 0; s <= 48; s++) points.push([-e + (2 * e * s) / 48, -pole])
  for (let s = 0; s <= 24; s++) points.push([e, -pole + (2 * pole * s) / 24])
  for (let s = 0; s <= 48; s++) points.push([e - (2 * e * s) / 48, pole])
  for (let s = 0; s <= 24; s++) points.push([-e, pole - (2 * pole * s) / 24])
  points.forEach(([l, q], i) => {
    m.emit(l, q, 0)
    if (i === 0) path.moveTo(PX, PY)
    else path.lineTo(PX, PY)
  })
  path.closePath()
  if (fill > 0) {
    ctx.fillStyle = rgba('24,24,26', fill)
    ctx.fill(path)
  }
  ctx.strokeStyle = rgba(c, a * 0.55)
  ctx.lineWidth = 0.9
  ctx.stroke(path)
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
  const circle = (radius: number, dash?: number[], alpha = 0.6, width = 0.7) => {
    const path = new Path2D()
    for (let s = 0; s <= 120; s++) {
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
    ctx.beginPath()
    ctx.arc(PX, PY, 3.5, 0, TAU)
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

/** Biome shares by area over land, largest first. */
export function biomeShares(b: SolidBlueprint) {
  const { biomes } = b.climate
  const totals = new Array<number>(BIOMES.length).fill(0)
  let land = 0
  for (let y = 0; y < biomes.height; y++) {
    const w = Math.cos(((y + 0.5) / biomes.height - 0.5) * Math.PI)
    for (let x = 0; x < biomes.width; x++) {
      const i = y * biomes.width + x
      let sum = 0
      for (let k = 0; k < BIOMES.length; k++) {
        totals[k] += biomes.data[i * BIOMES.length + k] * w
        sum += biomes.data[i * BIOMES.length + k]
      }
      if (sum > 0) land += w
    }
  }
  return BIOMES.map((name, k) => ({ name, share: land ? totals[k] / land : 0 })).sort((a, c) => c.share - a.share)
}
