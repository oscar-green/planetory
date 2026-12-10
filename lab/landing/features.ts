import { sampleGrid, worldFromParams, type SolidBlueprint } from 'planetory'
import {
  ACC,
  axisViewPose,
  clamp01,
  drawAxis,
  drawGlobe,
  drawSheetLayer,
  ease,
  GlobeMap,
  INK,
  label,
  prepare,
  rgba,
  rotX,
  SheetMap,
  sheetFrame,
  type Pose,
  type Prepared,
} from '../viewer/wizard/draw.js'
import { cloudLevel } from '../viewer/wizard/fields.js'
import { Morpher, type Needs } from '../viewer/wizard/morph.js'
import { sketchSteps } from '../viewer/wizard/sketch.js'
import type { LayerId } from '../viewer/wizard/steps.js'

/*
 * The "What it does" cards, drawn the way the builder draws its plates: ink
 * line art, with the layer each card is about in the accent. The worlds are
 * the builder's sketches (cheap stand-ins built on the page, not the
 * renderer's planet), made when a card first comes near the screen, and a
 * card animates only while it is on screen.
 */
const TAU = Math.PI * 2
const MONO = '500 11px ui-monospace, "SF Mono", Menlo, monospace'
const still = matchMedia('(prefers-reduced-motion: reduce)')
const morpher = new Morpher()

/** A world's sketch, built a few milliseconds at a time between frames so scrolling stays smooth. */
async function sketchOf(query: string): Promise<Prepared> {
  const steps = sketchSteps(worldFromParams(new URLSearchParams(query)), morpher)
  for (;;) {
    const started = performance.now()
    let next = steps.next()
    while (!next.done && performance.now() - started < 8) next = steps.next()
    if (next.done) return prepare(next.value.blueprint, next.value.art, next.value.fields, next.value.traced)
    await new Promise(done => requestAnimationFrame(done))
  }
}

/** The builder's view of a planet: a little above its equator, turned `turn` radians. */
function poseOf(p: Prepared, turn: number): Pose {
  const b = p.blueprint
  const facing = axisViewPose({ axis: b.axis, sun: b.sun })
  return { axis: { ...facing.axis, spinPhase: facing.axis.spinPhase + turn }, sun: facing.sun }
}

/** A plate: `layers` drawn in order, the last in the accent and the ones before it greyer with age, as in the builder; `neutral` draws all in grey. */
function plate(
  ctx: CanvasRenderingContext2D,
  p: Prepared,
  layers: LayerId[],
  cx: number,
  cy: number,
  r: number,
  turn: number,
  o: { t?: number; neutral?: boolean } = {},
) {
  const map = new GlobeMap(cx, cy, r).turn(poseOf(p, turn))
  drawGlobe(ctx, p, map, {
    layers,
    active: layers.length - 1,
    progress: () => 1,
    t: o.t ?? 0,
    alpha: 1,
    section: false,
    neutral: o.neutral,
  })
  return map
}

function line(ctx: CanvasRenderingContext2D, c: string, a: number, w: number, points: number[], dash: number[] = []) {
  ctx.strokeStyle = rgba(c, a)
  ctx.lineWidth = w
  ctx.setLineDash(dash)
  ctx.beginPath()
  for (let i = 0; i < points.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](points[i], points[i + 1])
  ctx.stroke()
  ctx.setLineDash([])
}
function dot(ctx: CanvasRenderingContext2D, c: string, a: number, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fillStyle = rgba(c, a)
  ctx.fill()
}

/** A card draws itself into the box its text leaves free, `t` seconds after it started. */
type Card = { ready: Promise<unknown>; draw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void }

/* ---------------------------------------------------------------- cards --- */

/** A whole world from a seed: the seed changes, and the coasts and plates flow into the next world's. */
function seedCard(): Card {
  const seeds = [7, 42, 1883, 311]
  const worlds: Prepared[] = []
  const ready = Promise.all(seeds.map((seed, i) => sketchOf(`kind=continents&seed=${seed}&plates=9`).then(p => (worlds[i] = p))))
  const HOLD = 4.5,
    MORPH = 1.6
  const needs: Needs = { coast: true, relief: true, climate: false, bands: false, plates: true, clouds: false }
  let cached: { key: string; frame: Prepared } | undefined
  /** The drawing `e` of the way from world `i` to the next, traced again from blended fields as the builder does. */
  function between(i: number, e: number): Prepared {
    const a = worlds[i],
      b = worlds[(i + 1) % worlds.length]
    if (e <= 0) return a
    if (e >= 1) return b
    const key = `${i}:${e.toFixed(3)}`
    if (cached?.key === key) return cached.frame
    const blended = morpher.blender.blend(a.fields!, b.fields!, e, needs)!
    const traced = morpher.trace(blended, needs)
    const frame = { ...b, lines: { ...b.lines, coast: traced.coast!, plates: traced.plates!, contours: traced.contours! }, fields: blended }
    cached = { key, frame }
    return frame
  }
  return {
    ready,
    draw(ctx, w, h, t) {
      const i = Math.floor(t / HOLD) % seeds.length
      const e = ease(clamp01(((t % HOLD) - (HOLD - MORPH)) / MORPH))
      const r = Math.min(h * 0.4, w * 0.34)
      const cx = w * 0.58,
        cy = h * 0.5
      plate(ctx, between(i, e), ['seed', 'terrain', 'plates'], cx, cy, r, t * 0.06)
      // The seed, counted over from one world to the next.
      const from = seeds[i],
        to = seeds[(i + 1) % seeds.length]
      const lx = Math.max(8, cx - r - 140),
        ly = cy + r * 0.6
      label(ctx, 'seed', lx, ly - 20, INK, 0.5, 'left', MONO)
      label(ctx, String(Math.round(from + (to - from) * e)), lx, ly, ACC, 1, 'left', '500 16px ui-monospace, "SF Mono", Menlo, monospace')
      label(ctx, '9 plates', lx, ly + 20, INK, 0.5, 'left', MONO)
    },
  }
}

/** Air and weather: wind, storms and cloud in the accent over the surface. */
function weatherCard(): Card {
  let p: Prepared | undefined
  const ready = sketchOf('kind=continents&seed=8&cloudCover=0.45&storms=0.8').then(v => (p = v))
  return {
    ready,
    draw(ctx, w, h, t) {
      if (!p) return
      plate(ctx, p, ['seed', 'water', 'weather'], w * 0.5, h * 0.5, Math.min(h * 0.36, w * 0.34), t * 0.03, { t })
    },
  }
}

/** Giants, moons and rings: a banded giant with its ring and moons in the accent. */
function giantCard(): Card {
  let p: Prepared | undefined
  const ready = sketchOf('kind=giant&seed=19&bands=12&stormCount=3&axisTilt=28&moons=2&rings=1.4%3A2.4%3A0.7%3Ac8b89a').then(v => (p = v))
  return {
    ready,
    draw(ctx, w, h, t) {
      if (!p) return
      plate(ctx, p, ['seed', 'bands', 'storms', 'orbit'], w * 0.5, h * 0.5, Math.min(h * 0.19, w * 0.15), t * 0.08, { t })
    },
  }
}

/** Lives in your scene: your camera, and your own mesh passing behind the planet and in front of it. */
function sceneCard(): Card {
  let p: Prepared | undefined
  const ready = sketchOf('kind=islands&seed=42').then(v => (p = v))
  const corners = [-1, 1].flatMap(i => [-1, 1].flatMap(j => [-1, 1].map(k => [i, j, k])))
  /** A wireframe cube at (x, y), `s` pixels on a side, turned `a` about its upright. */
  function cube(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, a: number, alpha: number) {
    const ca = Math.cos(a),
      sa = Math.sin(a),
      tilt = 0.45
    const at = corners.map(([i, j, k]) => {
      const z = -i * sa + k * ca
      return [x + (i * ca + k * sa) * s * 0.5, y - (j * Math.cos(tilt) - z * Math.sin(tilt)) * s * 0.5]
    })
    ctx.beginPath()
    for (let m = 0; m < 8; m++)
      for (let n = m + 1; n < 8; n++) {
        const apart = corners[m].reduce((sum, v, q) => sum + Math.abs(v - corners[n][q]), 0)
        if (apart !== 2) continue
        ctx.moveTo(at[m][0], at[m][1])
        ctx.lineTo(at[n][0], at[n][1])
      }
    ctx.strokeStyle = rgba(ACC, alpha)
    ctx.lineWidth = 1.1
    ctx.stroke()
  }
  return {
    ready,
    draw(ctx, w, h, t) {
      if (!p) return
      const r = Math.min(h * 0.32, w * 0.2)
      const cx = w * 0.62,
        cy = h * 0.5
      // Your camera at the left, looking at the planet.
      const camX = w * 0.1 + 12,
        camY = cy
      line(ctx, ACC, 0.3, 0.8, [w, cy - h * 0.55, camX + 9, camY, w, cy + h * 0.55], [3, 4])
      ctx.strokeStyle = rgba(ACC, 0.95)
      ctx.lineWidth = 1.1
      ctx.strokeRect(camX - 22, camY - 9, 22, 18)
      line(ctx, ACC, 0.95, 1.1, [camX, camY - 4, camX + 9, camY - 9, camX + 9, camY + 9, camX, camY + 4, camX, camY - 4])
      label(ctx, 'your camera', camX - 6, camY + 26, ACC, 0.85, 'center', MONO)
      // Your mesh on an orbit: drawn before the planet when behind it, so the planet's disc hides it.
      const a = t * 0.45 + 2
      const orbit = r * 1.55
      const mx = cx + Math.cos(a) * orbit,
        my = cy + Math.sin(a) * orbit * 0.22,
        behind = Math.sin(a) < 0
      const mesh = () => {
        cube(ctx, mx, my, 18 + Math.sin(a) * 3, t * 0.8, behind ? 0.5 : 0.95)
        label(ctx, 'your mesh', mx, my - 24, ACC, behind ? 0.35 : 0.85, 'center', MONO)
      }
      ctx.beginPath()
      ctx.ellipse(cx, cy, orbit, orbit * 0.22, 0, 0, TAU)
      ctx.setLineDash([2, 5])
      ctx.strokeStyle = rgba(INK, 0.25)
      ctx.lineWidth = 0.8
      ctx.stroke()
      ctx.setLineDash([])
      if (behind) mesh()
      plate(ctx, p, ['seed', 'climate', 'terrain', 'water'], cx, cy, r, t * 0.04, { neutral: true })
      if (!behind) mesh()
    },
  }
}

/** Change it while it runs: three live settings take turns, and the plate follows each at once. */
function changeCard(): Card {
  let p: Prepared | undefined
  const ready = sketchOf('kind=continents&seed=7&cloudCover=0.4&storms=0.4').then(v => (p = v))
  const SETTINGS: { key: string; layer: LayerId; min: number; max: number; from: number; to: number; text(v: number): string }[] = [
    { key: 'cloudCover', layer: 'weather', min: 0, max: 1, from: 0.4, to: 0.9, text: v => v.toFixed(2) },
    { key: 'axisTilt', layer: 'light', min: 0, max: 90, from: 23, to: 65, text: v => `${Math.round(v)}°` },
    { key: 'airDensity', layer: 'air', min: 0, max: 2.5, from: 1, to: 2.3, text: v => v.toFixed(2) },
  ]
  const TURN = 4
  return {
    ready,
    draw(ctx, w, h, t) {
      if (!p || p.fields?.body !== 'solid' || !p.fields.clouds) return
      const k = Math.floor(t / TURN) % SETTINGS.length
      // The live setting swings out and back within its turn.
      const swing = 0.5 - 0.5 * Math.cos((TAU * (t % TURN)) / TURN)
      const value = (i: number) => (i === k ? SETTINGS[i].from + (SETTINGS[i].to - SETTINGS[i].from) * swing : SETTINGS[i].from)
      const b = p.blueprint as SolidBlueprint
      const frame: Prepared = {
        ...p,
        blueprint: { ...b, axis: { ...b.axis, tilt: (value(1) * Math.PI) / 180 }, air: { ...b.air, density: b.air.density * value(2) } },
        cloudLevel: cloudLevel(p.fields.clouds.quantiles, value(0)),
      }
      const order: LayerId[] = ['seed', 'terrain', 'water', 'light', 'weather', 'air']
      const layers = [...order.filter(l => l !== SETTINGS[k].layer), SETTINGS[k].layer]
      const map = plate(ctx, frame, layers, w * 0.72, h * 0.5, Math.min(h * 0.34, w * 0.2), t * 0.03, { t })
      drawAxis(ctx, map, k === 1 ? 1 : 0.5)
      // The settings, as the lab's sliders.
      const x0 = 24,
        x1 = Math.min(w * 0.42, 220)
      SETTINGS.forEach((s, i) => {
        const on = i === k,
          c = on ? ACC : INK,
          a = on ? 1 : 0.5
        const y = h * 0.5 - 46 + i * 52
        const x = x0 + ((x1 - x0) * (value(i) - s.min)) / (s.max - s.min)
        label(ctx, s.key, x0, y - 14, c, a, 'left', MONO)
        label(ctx, s.text(value(i)), x1, y - 14, c, a, 'right', MONO)
        line(ctx, INK, 0.18, 2, [x0, y, x1, y])
        line(ctx, c, on ? 1 : 0.4, 2, [x0, y, x, y])
        dot(ctx, c, on ? 1 : 0.6, x, y, on ? 5 : 4)
      })
    },
  }
}

/** The planet as data: the builder's layer sheets stacked, with a probe reading each one where it passes. */
function dataCard(): Card {
  let p: Prepared | undefined
  const ready = sketchOf('kind=continents&seed=7').then(v => (p = v))
  const SHEETS: LayerId[] = ['climate', 'plates', 'terrain']
  const TILT = 1.15
  return {
    ready,
    draw(ctx, w, h, t) {
      if (!p) return
      const b = p.blueprint as SolidBlueprint
      const n = SHEETS.length
      const depth = Math.PI * Math.cos(TILT) * 1.12
      const pitch = depth * 1.15
      const readW = 130
      const unit = Math.min((w - readW - 24) / (TAU * 1.06), (h - 48) / (pitch * (n - 1) + depth))
      // A probe wandering over the planet, read on every sheet.
      const lam = 2.3 * Math.sin(t * 0.19),
        phi = 0.8 * Math.sin(t * 0.31 + 1)
      const lon = lam + Math.PI / 2
      const dir: [number, number, number] = [Math.cos(phi) * Math.cos(lon), Math.sin(phi), Math.cos(phi) * Math.sin(lon)]
      const gx = Math.floor((((Math.atan2(dir[2], dir[0]) / TAU + 0.5) * 256) % 256) + 256) % 256,
        gy = Math.min(127, Math.max(0, Math.floor((phi / Math.PI + 0.5) * 128)))
      const readings = [
        ['temperature', sampleGrid(b.climate.temperature, dir).toFixed(2)],
        ['plate', String(b.plates.owner[gy * 256 + gx])],
        ['height', sampleGrid(b.height, dir).toFixed(3)],
      ]
      const probes: [number, number][] = []
      const edges: [number, number][] = []
      SHEETS.forEach((id, k) => {
        const m = new SheetMap()
        m.s = rotX(-TILT)
        m.e = m.s
        m.lon0 = Math.PI / 2
        m.unit = unit
        m.cx = 16 + (w - readW - 16) / 2
        m.cy = h / 2
        m.perspective = 1 / 11
        m.C = [-m.s[2], -m.s[5], -m.s[8]]
        m.lift = (k - (n - 1) / 2) * pitch
        sheetFrame(ctx, m, INK, 0.6, k === 0 ? 0.92 : 0.75)
        drawSheetLayer(ctx, id, p, m, { c: INK, a: 0.85, prog: 1, t, focus: true, age: 0, sheet: true })
        probes.push(m.point(lam, phi))
        edges.push(m.point(Math.PI, 0))
      })
      // The probe: a plumb line through the stack, a mark on each sheet and a leader to its reading.
      line(ctx, ACC, 0.6, 0.8, [...probes[0], ...probes[n - 1]], [2, 3])
      probes.forEach(([x, y], k) => {
        const rx = w - readW + 16,
          ry = edges[k][1]
        line(ctx, ACC, 0.4, 0.8, [x, y, rx - 6, ry])
        dot(ctx, ACC, 1, x, y, 3)
        label(ctx, readings[k][0], rx, ry - 8, INK, 0.55, 'left', MONO)
        label(ctx, readings[k][1], rx, ry + 8, ACC, 1, 'left', MONO)
      })
    },
  }
}

const CARDS: Record<string, () => Card> = {
  seed: seedCard,
  weather: weatherCard,
  giant: giantCard,
  scene: sceneCard,
  change: changeCard,
  data: dataCard,
}

/** Starts every card: each builds its world when first near the screen and animates only while on it. */
export function startFeatures() {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-feature]')) {
    let card: Card | undefined
    let visible = false
    let frame = 0
    let started = 0
    const ctx = canvas.getContext('2d')!
    const render = (now = performance.now()) => {
      frame = 0
      const dpr = Math.min(2, devicePixelRatio)
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      // The drawing takes the room the text leaves: beside it on a wide card, under it on the others.
      const own = canvas.getBoundingClientRect(),
        text = canvas.parentElement!.querySelector('p')!.getBoundingClientRect()
      const beside = w >= 600
      const x = beside ? text.right - own.left + 8 : 0,
        y = beside ? 0 : text.bottom - own.top
      ctx.translate(x, y)
      card?.draw(ctx, w - x, h - y, still.matches ? 0 : Math.max(0, now - started) / 1000)
      if (visible && !still.matches) frame = requestAnimationFrame(render)
    }
    new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
        if (visible && !card) {
          card = CARDS[canvas.dataset.feature!]()
          void card.ready.then(() => {
            started = performance.now()
            canvas.classList.add('drawn')
            if (!frame) render()
          })
        }
        if (visible && !frame && started) frame = requestAnimationFrame(render)
      },
      { rootMargin: '200px' },
    ).observe(canvas)
    new ResizeObserver(() => !frame && started && render()).observe(canvas)
  }
}
