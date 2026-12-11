/*
 * The "What it does" cards: one small line drawing each, in the site's ink
 * and accent, about the one thing its card says. Plain 2D canvas, no planet
 * code. A drawing rests until the pointer comes over its card; then it plays,
 * and some parts follow the pointer. On a touch screen the drawings play on
 * their own while they are on screen. A reader who asks for less motion gets
 * the pointer's effects without the playing.
 */
const TAU = Math.PI * 2
const INK = '232,228,220'
const ACC = '227,168,87'
const BG = '18,18,19'
const MONO = (size = 11) => `500 ${size}px ui-monospace, "SF Mono", Menlo, monospace`
const still = matchMedia('(prefers-reduced-motion: reduce)')
const touch = matchMedia('(hover: none)')

const rgba = (c: string, a: number) => `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const ease = (x: number) => clamp01(x) * clamp01(x) * (3 - 2 * clamp01(x))

function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  c: string,
  a: number,
  align: CanvasTextAlign = 'left',
  size = 11,
) {
  ctx.font = MONO(size)
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillStyle = rgba(c, a)
  ctx.fillText(s, x, y)
}
function stroke(ctx: CanvasRenderingContext2D, c: string, a: number, w: number, dash: number[] = []) {
  ctx.strokeStyle = rgba(c, a)
  ctx.lineWidth = w
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}
function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, h / 2)
  ctx.fillStyle = rgba(BG, 1)
  ctx.fill()
  stroke(ctx, INK, 0.22, 1)
}
type V3 = [number, number, number]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
/** A small seeded stream of numbers from 0 to 1. */
function stream(seed: number) {
  let s = (seed ^ 0x2c1b3c6d) >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}

/** What a card knows on each frame. */
type Input = {
  /** How far the card is hovered, eased from 0 to 1. */
  k: number
  /** Whether the pointer is over the card (always, on a touch screen). */
  over: boolean
  /** Seconds of play: time that runs while the card is hovered and slows to a stop as the pointer leaves. */
  play: number
  /** Seconds since the last frame. */
  dt: number
  /** Whether the reader asked for less motion. */
  calm: boolean
  /** The pointer in the drawing's pixels, eased toward where it is; undefined on a touch screen or before it first comes over. */
  x?: number
  y?: number
}
/** A card's drawing, made fresh per canvas: draws one frame and returns true while it still needs frames. */
type Card = (ctx: CanvasRenderingContext2D, w: number, h: number, input: Input) => boolean | void

/** The pointer's pull: from `rest` toward `to` as the card is hovered. */
const toward = (rest: number, to: number | undefined, k: number) => (to === undefined ? rest : rest + (to - rest) * k)

/** A whole world from a seed: hovering draws new seeds, and the globe leans toward the pointer. */
function seedCard(): Card {
  const seeds = [1883, 42, 7, 90210, 311, 2026, 64]
  const HOLD = 1.8
  /** 1 once a drawing in progress has been let finish after the pointer left. */
  let settle = 1
  return (ctx, w, h, { k, over, play, dt, x, y }) => {
    settle = over ? 0 : Math.min(1, settle + dt * 2.5)
    // At rest the first seed; once hovered, a new seed every HOLD seconds of play.
    const i = play > 0 ? (Math.floor(play / HOLD) + 1) % seeds.length : 0
    const local = play > 0 ? play % HOLD : HOLD
    const value = String(seeds[i])
    const shown = over && local < 0.3 ? value.replace(/\d/g, () => String(Math.floor(Math.random() * 10))) : value
    const cx = w / 2
    pill(ctx, cx - 62, 14, 124, 28)
    text(ctx, 'seed', cx - 46, 28, INK, 0.5)
    text(ctx, shown, cx + 46, 28, ACC, 1, 'right')
    ctx.beginPath()
    ctx.moveTo(cx, 42)
    ctx.lineTo(cx, 62)
    stroke(ctx, INK, 0.3, 1, [2, 3])
    // A globe of plates around a few seeded centres. Two plates meet on the great circle halfway between
    // their centres, where no third centre is nearer: those arcs are traced and drawn on the turning globe.
    const r = Math.min(w * 0.22, (h - 80) / 2)
    const cy = 62 + r + 6
    const next = stream(seeds[i])
    const sites: V3[] = []
    for (let s = 0; s < 7; s++) {
      const z = next() * 2 - 1,
        a = next() * TAU,
        q = Math.sqrt(1 - z * z)
      sites.push([q * Math.cos(a), z, q * Math.sin(a)])
    }
    // It turns as it plays, and leans toward the pointer.
    const spin = 0.6 + play * 0.4 + toward(0, x === undefined ? undefined : ((x - cx) / r) * 0.5, k),
      lean = toward(0.35, y === undefined ? undefined : 0.35 + ((y - cy) / r) * 0.35, k)
    const cs = Math.cos(spin),
      sn = Math.sin(spin),
      tc = Math.cos(lean),
      ts = Math.sin(lean)
    const view = ([px, py, pz]: V3) => {
      const X = px * cs - pz * sn,
        Z = px * sn + pz * cs
      return [cx + X * r, cy - (py * tc - Z * ts) * r, py * ts + Z * tc] as const
    }
    const trace = (point: (a: number) => V3 | undefined, steps: number) => {
      let on = false
      for (let s = 0; s <= steps; s++) {
        const p = point((s / 220) * TAU)
        const v = p && view(p)
        if (!v || v[2] < 0) on = false
        else if (on) ctx.lineTo(v[0], v[1])
        else {
          ctx.moveTo(v[0], v[1])
          on = true
        }
      }
    }
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fillStyle = rgba('22,22,23', 1)
    ctx.fill()
    // The equator, faint, for the sense of a sphere.
    ctx.beginPath()
    trace(a => [Math.cos(a), 0, Math.sin(a)], 220)
    stroke(ctx, INK, 0.18, 1)
    // A new seed's plates draw in; one still drawing when the pointer leaves finishes.
    const grow = Math.max(ease((local - 0.25) / 0.9), settle)
    ctx.beginPath()
    for (let m = 0; m < sites.length; m++)
      for (let n = m + 1; n < sites.length; n++) {
        const A = sites[m],
          B = sites[n]
        const normal = norm([A[0] - B[0], A[1] - B[1], A[2] - B[2]])
        const u = norm(cross(normal, Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
        const v = cross(normal, u)
        trace(a => {
          const p: V3 = [0, 1, 2].map(q => u[q] * Math.cos(a) + v[q] * Math.sin(a)) as V3
          const d = dot(A, p)
          return d > -0.2 && sites.every((S, q) => q === m || q === n || dot(S, p) <= d) ? p : undefined
        }, 220 * grow)
      }
    stroke(ctx, ACC, 0.95, 1.2)
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    stroke(ctx, INK, 0.6, 1)
    return k > 0.001 || settle < 1
  }
}

/** Air and weather: the edge of a planet and its air. The pointer moves the sunlit glow, clouds drift and lightning strikes under it. */
function weatherCard(): Card {
  return (ctx, w, h, { k, over, play, x }) => {
    // A horizon: the top of a very large planet, its centre far below the card.
    const R = w * 1.6
    const cx = w / 2,
      cy = h * 0.62 + R
    /** The point of the limb above `px`, and its angle. */
    const limb = (px: number) => {
      const a = Math.atan2(-Math.sqrt(Math.max(0, R * R - (px - cx) ** 2)), px - cx)
      return { a, x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R }
    }
    ctx.beginPath()
    ctx.arc(cx, cy, R, 0, TAU)
    ctx.fillStyle = rgba('24,24,25', 1)
    ctx.fill()
    stroke(ctx, INK, 0.75, 1.2)
    // The air: an even glow, brightest where the sunlight comes through (under the pointer, when there is one).
    const glow = ctx.createRadialGradient(cx, cy, R, cx, cy, R + 70)
    glow.addColorStop(0, rgba(ACC, 0.14))
    glow.addColorStop(1, rgba(ACC, 0))
    ctx.beginPath()
    ctx.arc(cx, cy, R + 70, 0, TAU)
    ctx.arc(cx, cy, R, 0, TAU, true)
    ctx.fillStyle = glow
    ctx.fill()
    const sun = limb(Math.max(16, Math.min(w - 16, toward(w * 0.72, x, k))))
    const spot = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, 130)
    spot.addColorStop(0, rgba(ACC, 0.18 + 0.2 * k))
    spot.addColorStop(1, rgba(ACC, 0))
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, R + 80, 0, TAU)
    ctx.arc(cx, cy, R, 0, TAU, true)
    ctx.clip()
    ctx.fillStyle = spot
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
    for (let s = 1; s <= 3; s++) {
      ctx.beginPath()
      ctx.arc(cx, cy, R + s * 18, Math.PI * 1.2, Math.PI * 1.8)
      stroke(ctx, ACC, 0.5 - s * 0.12 + 0.15 * k, 0.8, s === 1 ? [] : [2, 3 + s * 2])
    }
    text(ctx, 'scattering', sun.x, sun.y - 3 * 18 - 10, ACC, 0.45 + 0.4 * k, 'center', 10)
    // Clouds: short arcs low in the air, drifting at their own speeds while the card plays.
    const next = stream(5)
    for (let s = 0; s < 14; s++) {
      const height = 4 + next() * 12,
        len = 0.02 + next() * 0.04,
        speed = 0.012 + next() * 0.02
      const a0 = Math.PI * 1.5 - 0.42 + ((next() * 0.84 + play * speed) % 0.84)
      ctx.beginPath()
      ctx.arc(cx, cy, R + height, a0, a0 + len)
      stroke(ctx, INK, 0.55, 1.4)
    }
    // Lightning: while hovered, a short jagged stroke near the sunlit spot every second or so.
    const beat = Math.floor(play / 1.1),
      phase = play % 1.1
    if (over && beat > 0 && phase < 0.16 && (phase < 0.06 || phase > 0.1)) {
      const at = limb(sun.x + (stream(beat)() - 0.5) * 70)
      const ux = Math.cos(at.a),
        uy = Math.sin(at.a)
      const along = (out: number, side: number) => [at.x + ux * out - uy * side, at.y + uy * out + ux * side] as const
      ctx.beginPath()
      ctx.moveTo(...along(16, 0))
      ctx.lineTo(...along(10, -4))
      ctx.lineTo(...along(8, 2))
      ctx.lineTo(...along(0, -2))
      stroke(ctx, ACC, 1, 1.4)
      const flash = ctx.createRadialGradient(...along(8, 0), 0, ...along(8, 0), 30)
      flash.addColorStop(0, rgba(ACC, 0.25))
      flash.addColorStop(1, rgba(ACC, 0))
      ctx.fillStyle = flash
      ctx.fillRect(at.x - 40, at.y - 40, 80, 80)
    }
    return k > 0.001
  }
}

/** Giants, moons and rings: a banded giant, its ring and a moon. The pointer is the sun: the lit side and the moon's shadow follow it. */
function giantCard(): Card {
  return (ctx, w, h, { k, play, x, y }) => {
    const cx = w / 2,
      cy = h / 2 + 4
    const r = Math.min(h * 0.26, w * 0.16)
    const tilt = -0.32
    // The sun's direction on screen: from the upper left at rest, from the pointer when it is near.
    let sx = -0.75,
      sy = -0.66
    if (x !== undefined && y !== undefined) {
      const l = Math.hypot(x - cx, y - cy) || 1
      sx = toward(sx, (x - cx) / l, k)
      sy = toward(sy, (y - cy) / l, k)
      const l2 = Math.hypot(sx, sy) || 1
      sx /= l2
      sy /= l2
    }
    const sunAngle = Math.atan2(sy, sx)
    const ring = (part: 'back' | 'front') => {
      for (const [f, a] of [
        [1.55, 0.7],
        [1.75, 0.95],
        [1.95, 0.6],
        [2.15, 0.35],
      ]) {
        ctx.beginPath()
        ctx.ellipse(cx, cy, r * f, r * f * 0.28, tilt, part === 'back' ? Math.PI : 0, part === 'back' ? TAU : Math.PI)
        stroke(ctx, ACC, a, 1)
      }
    }
    ring('back')
    // The planet: a dark disc, its bands as wavy lines, the night side shaded away from the sun.
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fillStyle = rgba('22,22,23', 1)
    ctx.fill()
    ctx.clip()
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(tilt)
    ;[-0.75, -0.5, -0.32, -0.12, 0.08, 0.3, 0.5, 0.72].forEach((b, n) => {
      ctx.beginPath()
      for (let px = -r; px <= r; px += 3) {
        const py = b * r + Math.sin(px * 0.12 + play * (n % 2 ? 1.2 : -0.9) + n) * 1.4
        if (px === -r) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      stroke(ctx, INK, 0.4, 1)
    })
    const storm = (((play * 10 + r) % (2.4 * r)) - 1.2 * r) * 0.95
    ctx.beginPath()
    ctx.ellipse(storm, 0.4 * r, r * 0.16, r * 0.08, 0, 0, TAU)
    stroke(ctx, INK, 0.7, 1)
    ctx.restore()
    ctx.beginPath()
    ctx.arc(cx - sx * r * 0.75, cy - sy * r * 0.75, r * 1.2, 0, TAU)
    ctx.fillStyle = rgba(BG, 0.6)
    ctx.fill()
    ctx.restore()
    // The moon, on a wider orbit in the ring's plane.
    const a = 2.2 + play * 0.9
    const orbit = r * 2.6
    const ox = Math.cos(a) * orbit,
      oy = Math.sin(a) * orbit * 0.28
    const mx = cx + ox * Math.cos(tilt) - oy * Math.sin(tilt),
      my = cy + ox * Math.sin(tilt) + oy * Math.cos(tilt)
    const front = Math.sin(a) > 0
    ctx.beginPath()
    ctx.ellipse(cx, cy, orbit, orbit * 0.28, tilt, 0, TAU)
    stroke(ctx, INK, 0.2, 0.8, [2, 5])
    const moon = () => {
      ctx.beginPath()
      ctx.arc(mx, my, 5, 0, TAU)
      ctx.fillStyle = rgba(BG, 1)
      ctx.fill()
      stroke(ctx, INK, 0.5, 1)
      ctx.beginPath()
      ctx.arc(mx, my, 5, sunAngle - 1.4, sunAngle + 1.4)
      stroke(ctx, INK, 1, 1.6)
    }
    if (!front) moon()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    stroke(ctx, INK, 0.35, 1)
    ctx.beginPath()
    ctx.arc(cx, cy, r, sunAngle - 1.5, sunAngle + 1.5)
    stroke(ctx, INK, 0.9, 1.6)
    ring('front')
    if (front) {
      // The moon's shadow, cast away from the sun onto the planet when it falls there.
      for (let s = 0; s < 4 * r; s += 2) {
        const px = mx - sx * s,
          py = my - sy * s
        if (Math.hypot(px - cx, py - cy) > r - 4) continue
        ctx.beginPath()
        ctx.arc(px, py, 4, 0, TAU)
        ctx.fillStyle = rgba(ACC, 0.95)
        ctx.fill()
        break
      }
      moon()
    }
    return k > 0.001
  }
}

/** Lives in your scene: hovering types the one line that adds the planet, and it joins your scene's tree. */
function sceneCard(): Card {
  /** How far the line is typed and the planet added, from 0 to 1. */
  let shown = 0
  return (ctx, w, h, { over, dt, calm }) => {
    shown = calm ? (over ? 1 : 0) : clamp01(shown + (over ? dt / 1.6 : -dt / 0.6))
    const x = Math.max(20, w / 2 - 92),
      y = 22
    const code = 'scene.add(planet)'
    const typed = code.slice(0, Math.round(clamp01(shown / 0.6) * code.length))
    pill(ctx, x - 12, y - 14, 196, 28)
    text(ctx, '>', x, y, INK, 0.4)
    text(ctx, typed, x + 14, y, INK, 0.9)
    // A cursor: blinking while the pointer is over the card, steady and faint at rest.
    const blink = over ? (performance.now() % 1000 < 550 ? 0.9 : 0) : 0.35
    ctx.fillStyle = rgba(INK, blink)
    ctx.fillRect(x + 14 + ctx.measureText(typed).width + 1, y - 6, 6, 12)
    const rows: [string, string][] = [
      ['scene', ''],
      ['camera', 'PerspectiveCamera'],
      ['ship', 'Mesh'],
      ['sun', 'DirectionalLight'],
      ['planet', 'PlanetSystem'],
    ]
    const added = ease((shown - 0.65) / 0.35)
    rows.forEach(([name, kind], n) => {
      const ry = y + 44 + n * 26
      const last = n === rows.length - 1
      const a = last ? added : 1
      if (a <= 0) return
      const indent = n === 0 ? 0 : 18
      if (n > 0) {
        ctx.beginPath()
        ctx.moveTo(x + 4, ry - 26 + (n === 1 ? 8 : 0))
        ctx.lineTo(x + 4, ry)
        ctx.lineTo(x + indent - 2, ry)
        stroke(ctx, INK, 0.25 * a, 1)
      }
      const shift = last ? (1 - added) * 10 : 0
      text(ctx, name, x + indent + 4 + shift, ry, last ? ACC : INK, (last ? 1 : 0.8) * a)
      text(ctx, kind, x + 182 + shift, ry, last ? ACC : INK, (last ? 0.7 : 0.35) * a, 'right', 10)
    })
    return over || shown > 0
  }
}

/** Change it while it runs: the slider follows the pointer, and the world's JSON follows the slider. */
function changeCard(): Card {
  let cover = 0.4
  return (ctx, w, h, { k, over, play, dt, x }) => {
    const x0 = Math.max(20, w / 2 - 100),
      x1 = x0 + 200
    // The pointer sets it; on a touch screen it swings on its own.
    const target = x === undefined ? (over ? 0.5 - 0.35 * Math.cos(play * 0.7) : cover) : over ? clamp01((x - x0) / (x1 - x0)) : cover
    cover += (target - cover) * (1 - Math.exp(-dt * 14))
    let y = 24
    text(ctx, 'cloudCover', x0, y, INK, 0.6)
    text(ctx, cover.toFixed(2), x1, y, ACC, 1, 'right')
    y += 20
    ctx.beginPath()
    ctx.moveTo(x0, y)
    ctx.lineTo(x1, y)
    stroke(ctx, INK, 0.2, 2)
    const kx = x0 + (x1 - x0) * cover
    ctx.beginPath()
    ctx.moveTo(x0, y)
    ctx.lineTo(kx, y)
    stroke(ctx, ACC, 1, 2)
    ctx.beginPath()
    ctx.arc(kx, y, 6 + 2 * k, 0, TAU)
    ctx.fillStyle = rgba(ACC, 1)
    ctx.fill()
    // The world as JSON, the changed line lit.
    const lines: [string, string, boolean][] = [
      ['{', '', false],
      ['  "kind": ', '"islands",', false],
      ['  "seed": ', '42,', false],
      ['  "cloudCover": ', `${cover.toFixed(2)},`, true],
      ['  "moons": ', '1', false],
      ['}', '', false],
    ]
    y += 30
    ctx.beginPath()
    ctx.roundRect(x0 - 12, y - 10, x1 - x0 + 24, lines.length * 18 + 12, 8)
    stroke(ctx, INK, 0.15, 1)
    lines.forEach(([key, value, lit], n) => {
      const ly = y + 6 + n * 18
      if (lit) {
        ctx.fillStyle = rgba(ACC, 0.06 + 0.08 * k)
        ctx.fillRect(x0 - 11, ly - 9, x1 - x0 + 22, 18)
      }
      text(ctx, key, x0, ly, INK, 0.55)
      ctx.font = MONO()
      text(ctx, value, x0 + ctx.measureText(key).width, ly, lit ? ACC : INK, lit ? 1 : 0.8)
    })
    return k > 0.001 || Math.abs(target - cover) > 0.0005
  }
}

/** The planet as data: a grid of heights, read under the pointer. */
function dataCard(): Card {
  return (ctx, w, h, { k, play, x, y }) => {
    const cols = 6,
      rows = 6,
      cw = Math.min(56, (w - 32) / cols),
      ch = 26
    const gx = w / 2 - (cols * cw) / 2 + cw / 2,
      gy = 26
    text(ctx, 'blueprint.height', gx - cw / 2, gy - 6, INK, 0.45, 'left', 10)
    // Smooth heights, as a terrain grid has them.
    const height = (c: number, r: number) =>
      0.42 * Math.sin(c * 0.9 + 0.4) * Math.cos(r * 0.7 - 0.3) + 0.25 * Math.sin(c * 0.37 + r * 1.3) - 0.05
    // The probe: under the pointer, or wandering on a touch screen.
    const px = x === undefined ? (cols - 1) * (0.5 + 0.42 * Math.sin(play * 0.5)) : Math.max(0, Math.min(cols - 1, (x - gx) / cw))
    const py = y === undefined ? (rows - 1) * (0.5 + 0.4 * Math.sin(play * 0.37 + 1)) : Math.max(0, Math.min(rows - 1, (y - gy - 20) / ch))
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const near = k * Math.max(0, 1 - Math.hypot(c - px, r - py) / 1.6)
        // Faded toward the edges, as if the grid runs on.
        const edge = Math.min(1, (c + 1) / 1.5, (cols - c) / 1.5, (rows - r) / 2)
        const v = height(c, r)
        const s = (v < 0 ? '−' : ' ') + Math.abs(v).toFixed(3)
        text(ctx, s, gx + c * cw, gy + 20 + r * ch, near > 0.35 ? ACC : INK, (0.22 + (v < 0 ? 0 : 0.18) + near * 0.8) * edge, 'center')
      }
    if (k > 0.01) {
      const c = Math.round(px),
        r = Math.round(py)
      ctx.beginPath()
      ctx.roundRect(gx + c * cw - cw / 2 + 4, gy + 20 + r * ch - ch / 2 + 2, cw - 8, ch - 4, 6)
      stroke(ctx, ACC, 0.85 * k, 1)
    }
    return k > 0.001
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

/** Starts every card's drawing: drawn once when it comes on screen, then again on every frame while it is hovered or playing. */
export function startFeatures() {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-feature]')) {
    const make = CARDS[canvas.dataset.feature!]
    if (!make) continue
    const card = make()
    const box = canvas.parentElement!
    const ctx = canvas.getContext('2d')!
    let visible = false,
      frame = 0,
      last = 0,
      over = false,
      k = 0,
      play = 0
    let px: number | undefined, py: number | undefined, sx: number | undefined, sy: number | undefined
    const render = (now = performance.now()) => {
      frame = 0
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      const auto = touch.matches
      const want = over || auto ? 1 : 0
      k += (want - k) * (1 - Math.exp(-dt * 7))
      if (Math.abs(want - k) < 0.001) k = want
      if (!still.matches) play += dt * k
      if (px !== undefined && py !== undefined) {
        sx = sx === undefined ? px : sx + (px - sx) * (1 - Math.exp(-dt * 14))
        sy = sy === undefined ? py : sy + (py - sy) * (1 - Math.exp(-dt * 14))
      }
      const dpr = Math.min(2, devicePixelRatio)
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const input = { k, over: over || auto, play, dt, calm: still.matches, x: auto ? undefined : sx, y: auto ? undefined : sy }
      const moving = card(ctx, w, h, input)
      if (visible && (moving || over || (auto && !still.matches))) frame = requestAnimationFrame(render)
      else last = 0
    }
    const wake = () => {
      if (visible && !frame) frame = requestAnimationFrame(render)
    }
    box.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return
      const r = canvas.getBoundingClientRect()
      px = event.clientX - r.left
      py = event.clientY - r.top
      const b = box.getBoundingClientRect()
      box.style.setProperty('--x', `${event.clientX - b.left}px`)
      box.style.setProperty('--y', `${event.clientY - b.top}px`)
      over = true
      wake()
    })
    box.addEventListener('pointerleave', () => {
      over = false
      wake()
    })
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      wake()
    }).observe(canvas)
    new ResizeObserver(wake).observe(canvas)
  }
}
