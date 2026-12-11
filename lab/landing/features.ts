/*
 * The "What it does" cards: one small line drawing each, in the site's ink
 * and accent, about the one thing its card says. Plain 2D canvas, no planet
 * code; a card animates only while it is on screen, and holds a still frame
 * for a reader who asks for less motion.
 */
const TAU = Math.PI * 2
const INK = '232,228,220'
const ACC = '227,168,87'
const BG = '18,18,19'
const MONO = (size = 11) => `500 ${size}px ui-monospace, "SF Mono", Menlo, monospace`
const still = matchMedia('(prefers-reduced-motion: reduce)')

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

/** A card draws itself into the box under its text, `t` seconds after it first came into view. */
type Card = { still: number; draw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void }

/** A whole world from a seed: a seed goes in, and a globe's plates are drawn from it. */
const seed: Card = {
  still: 2,
  draw(ctx, w, h, t) {
    const seeds = [1883, 42, 7, 90210, 311]
    const HOLD = 3.5
    const i = Math.floor(t / HOLD) % seeds.length
    const local = t % HOLD
    // The seed, its digits scrambling for a moment as it changes.
    const value = String(seeds[i])
    const shown = local < 0.45 ? value.replace(/\d/g, () => String(Math.floor(Math.random() * 10))) : value
    const cx = w / 2
    pill(ctx, cx - 62, 14, 124, 28)
    text(ctx, 'seed', cx - 46, 28, INK, 0.5)
    text(ctx, shown, cx + 46, 28, ACC, 1, 'right')
    ctx.beginPath()
    ctx.moveTo(cx, 42)
    ctx.lineTo(cx, 62)
    stroke(ctx, INK, 0.3, 1, [2, 3])
    // A globe of plates around a few seeded centres. Two plates meet on the great circle halfway between
    // their centres, where no third centre is nearer: those arcs are traced and drawn on a turning globe.
    const r = Math.min(w * 0.22, (h - 80) / 2)
    const cy = 62 + r + 6
    const next = stream(seeds[i])
    const sites: V3[] = []
    for (let k = 0; k < 7; k++) {
      const z = next() * 2 - 1,
        a = next() * TAU,
        q = Math.sqrt(1 - z * z)
      sites.push([q * Math.cos(a), z, q * Math.sin(a)])
    }
    const spin = t * 0.25,
      cs = Math.cos(spin),
      sn = Math.sin(spin)
    const tiltC = Math.cos(0.35),
      tiltS = Math.sin(0.35)
    /** Screen point and facing of a planet direction, turned by the spin and tipped toward the viewer. */
    const view = ([x, y, z]: V3) => {
      const X = x * cs - z * sn,
        Z = x * sn + z * cs
      const Y = y * tiltC - Z * tiltS,
        Z2 = y * tiltS + Z * tiltC
      return [cx + X * r, cy - Y * r, Z2] as const
    }
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fillStyle = rgba('22,22,23', 1)
    ctx.fill()
    // The equator, faint, for the sense of a sphere.
    ctx.beginPath()
    for (let s = 0, on = false; s <= 96; s++) {
      const a = (s / 96) * TAU
      const [x, y, z] = view([Math.cos(a), 0, Math.sin(a)])
      if (z < 0) on = false
      else if (on) ctx.lineTo(x, y)
      else {
        ctx.moveTo(x, y)
        on = true
      }
    }
    stroke(ctx, INK, 0.18, 1)
    // The plates draw in after each new seed.
    const grow = ease((local - 0.35) / 1.1)
    ctx.beginPath()
    for (let m = 0; m < sites.length; m++)
      for (let n = m + 1; n < sites.length; n++) {
        const A = sites[m],
          B = sites[n]
        const normal = norm([A[0] - B[0], A[1] - B[1], A[2] - B[2]])
        const u = norm(cross(normal, Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
        const v = cross(normal, u)
        let on = false
        const STEPS = 220
        for (let s = 0; s <= STEPS * grow; s++) {
          const a = (s / STEPS) * TAU
          const p: V3 = [
            u[0] * Math.cos(a) + v[0] * Math.sin(a),
            u[1] * Math.cos(a) + v[1] * Math.sin(a),
            u[2] * Math.cos(a) + v[2] * Math.sin(a),
          ]
          const d = dot(A, p)
          const edge = d > -0.2 && sites.every((S, k) => k === m || k === n || dot(S, p) <= d)
          const [x, y, z] = view(p)
          if (!edge || z < 0) on = false
          else if (on) ctx.lineTo(x, y)
          else {
            ctx.moveTo(x, y)
            on = true
          }
        }
      }
    stroke(ctx, ACC, 0.95, 1.2)
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    stroke(ctx, INK, 0.6, 1)
  },
}

/** Air and weather: the edge of a planet, its air in shells, clouds drifting and now and then a flash of lightning. */
const weather: Card = {
  still: 3,
  draw(ctx, w, h, t) {
    // A horizon: the top of a very large planet, its centre far below the card.
    const R = w * 1.6
    const cx = w / 2,
      cy = h * 0.62 + R
    const top = cy - R
    ctx.beginPath()
    ctx.arc(cx, cy, R, 0, TAU)
    ctx.fillStyle = rgba('24,24,25', 1)
    ctx.fill()
    stroke(ctx, INK, 0.75, 1.2)
    // The air: a soft glow and dashed shells, each a scale height higher and fainter.
    const glow = ctx.createRadialGradient(cx, cy, R, cx, cy, R + 70)
    glow.addColorStop(0, rgba(ACC, 0.22))
    glow.addColorStop(1, rgba(ACC, 0))
    ctx.beginPath()
    ctx.arc(cx, cy, R + 70, 0, TAU)
    ctx.arc(cx, cy, R, 0, TAU, true)
    ctx.fillStyle = glow
    ctx.fill()
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath()
      ctx.arc(cx, cy, R + k * 18, Math.PI * 1.2, Math.PI * 1.8)
      stroke(ctx, ACC, 0.6 - k * 0.15, 0.8, k === 1 ? [] : [2, 3 + k * 2])
    }
    text(ctx, 'scattering', w - 16, top - 3 * 18 - 8, ACC, 0.5, 'right', 10)
    // Clouds: short arcs low in the air, drifting at their own speeds.
    const next = stream(5)
    for (let k = 0; k < 14; k++) {
      const height = 4 + next() * 12,
        len = 0.02 + next() * 0.04,
        speed = 0.004 + next() * 0.006
      const a0 = Math.PI * 1.5 - 0.42 + ((next() * 0.84 + t * speed) % 0.84)
      ctx.beginPath()
      ctx.arc(cx, cy, R + height, a0, a0 + len)
      stroke(ctx, INK, 0.55, 1.4)
    }
    // Lightning: a jagged stroke from a cloud, a few frames every few seconds.
    const flash = t % 4.2
    if (flash > 3.0 && flash < 3.25 && (flash < 3.08 || flash > 3.15)) {
      const x = w * 0.62,
        y0 = top + 2
      ctx.beginPath()
      ctx.moveTo(x, y0 - 12)
      ctx.lineTo(x - 4, y0 - 4)
      ctx.lineTo(x + 2, y0 - 2)
      ctx.lineTo(x - 3, y0 + 10)
      stroke(ctx, ACC, 1, 1.4)
    }
  },
}

/** Giants, moons and rings: a banded giant, its ring, and a moon whose shadow crosses the bands. */
const giant: Card = {
  still: 4.6,
  draw(ctx, w, h, t) {
    const cx = w / 2,
      cy = h / 2 + 4
    const r = Math.min(h * 0.26, w * 0.16)
    const tilt = -0.32
    const ring = (part: 'back' | 'front') => {
      for (const [k, a] of [
        [1.55, 0.7],
        [1.75, 0.95],
        [1.95, 0.6],
        [2.15, 0.35],
      ]) {
        ctx.beginPath()
        ctx.ellipse(cx, cy, r * k, r * k * 0.28, tilt, part === 'back' ? Math.PI : 0, part === 'back' ? TAU : Math.PI)
        stroke(ctx, ACC, a, 1)
      }
    }
    ring('back')
    // The planet: a dark disc, its bands as wavy lines clipped to it.
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.fillStyle = rgba('22,22,23', 1)
    ctx.fill()
    ctx.clip()
    ctx.translate(cx, cy)
    ctx.rotate(tilt)
    const bands = [-0.75, -0.5, -0.32, -0.12, 0.08, 0.3, 0.5, 0.72]
    bands.forEach((b, k) => {
      ctx.beginPath()
      for (let x = -r; x <= r; x += 3) {
        const y = b * r + Math.sin(x * 0.12 + t * (k % 2 ? 0.8 : -0.6) + k) * 1.4
        if (x === -r) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      stroke(ctx, INK, 0.38, 1)
    })
    // A storm, carried along its band.
    const sx = (((t * 6 + r) % (2.4 * r)) - 1.2 * r) * 0.95
    ctx.beginPath()
    ctx.ellipse(sx, 0.4 * r, r * 0.16, r * 0.08, 0, 0, TAU)
    stroke(ctx, INK, 0.7, 1)
    ctx.restore()
    // The moon, on a wider orbit in the ring's plane.
    const a = t * 0.5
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
      stroke(ctx, INK, 0.9, 1)
    }
    if (!front) moon()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    stroke(ctx, INK, 0.75, 1.1)
    ring('front')
    if (front) {
      // In front, the moon's shadow falls on the planet, offset away from the sun at the upper left.
      const shx = mx + (cx - mx) * 0.45 + 6,
        shy = my + (cy - my) * 0.45 + 4
      if (Math.hypot(shx - cx, shy - cy) < r - 4) {
        ctx.beginPath()
        ctx.arc(shx, shy, 4, 0, TAU)
        ctx.fillStyle = rgba(ACC, 0.9)
        ctx.fill()
      }
      moon()
    }
  },
}

/** Lives in your scene: one line adds the planet to your scene, beside your own objects. */
const scene: Card = {
  still: 3,
  draw(ctx, w, h, t) {
    const CYCLE = 6
    const local = t % CYCLE
    const x = Math.max(20, w / 2 - 92),
      y = 22
    // The line, typed.
    const code = 'scene.add(planet)'
    const typed = code.slice(0, Math.floor(clamp01((local - 0.3) / 1.1) * code.length))
    pill(ctx, x - 12, y - 14, 196, 28)
    text(ctx, '>', x, y, INK, 0.4)
    text(ctx, typed, x + 14, y, INK, 0.9)
    if (typed.length < code.length && local % 1 < 0.5) ctx.fillRect(x + 14 + ctx.measureText(typed).width + 1, y - 6, 6, 12)
    // The scene as a tree: your objects, then the planet sliding in.
    const rows: [string, string][] = [
      ['scene', ''],
      ['camera', 'PerspectiveCamera'],
      ['ship', 'Mesh'],
      ['sun', 'DirectionalLight'],
      ['planet', 'PlanetSystem'],
    ]
    const added = ease((local - 1.5) / 0.6)
    const out = ease((local - (CYCLE - 0.6)) / 0.5)
    rows.forEach(([name, kind], k) => {
      const ry = y + 44 + k * 26
      const last = k === rows.length - 1
      const a = last ? added * (1 - out) : 1
      if (a <= 0) return
      const indent = k === 0 ? 0 : 18
      if (k > 0) {
        ctx.beginPath()
        ctx.moveTo(x + 4, ry - 26 + (k === 1 ? 8 : 0))
        ctx.lineTo(x + 4, ry)
        ctx.lineTo(x + indent - 2, ry)
        stroke(ctx, INK, 0.25 * a, 1)
      }
      const shift = last ? (1 - added) * 10 : 0
      text(ctx, name, x + indent + 4 + shift, ry, last ? ACC : INK, (last ? 1 : 0.8) * a)
      text(ctx, kind, x + 182 + shift, ry, last ? ACC : INK, (last ? 0.7 : 0.35) * a, 'right', 10)
    })
  },
}

/** Change it while it runs: a slider moves a setting, and the world's JSON follows. */
const change: Card = {
  still: 1.2,
  draw(ctx, w, h, t) {
    const v = 0.5 - 0.5 * Math.cos(t * 0.7)
    const cover = 0.15 + v * 0.7
    const x0 = Math.max(20, w / 2 - 100),
      x1 = x0 + 200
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
    ctx.arc(kx, y, 6, 0, TAU)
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
    lines.forEach(([key, value, lit], k) => {
      const ly = y + 6 + k * 18
      if (lit) {
        ctx.fillStyle = rgba(ACC, 0.1)
        ctx.fillRect(x0 - 11, ly - 9, x1 - x0 + 22, 18)
      }
      text(ctx, key, x0, ly, INK, 0.55)
      ctx.font = MONO()
      text(ctx, value, x0 + ctx.measureText(key).width, ly, lit ? ACC : INK, lit ? 1 : 0.8)
    })
  },
}

/** The planet as data: a grid of heights, read where a probe passes. */
const data: Card = {
  still: 2,
  draw(ctx, w, h, t) {
    const cols = 6,
      rows = 6,
      cw = Math.min(56, (w - 32) / cols),
      ch = 26
    const gx = w / 2 - (cols * cw) / 2 + cw / 2,
      gy = 26
    text(ctx, 'blueprint.height', gx - cw / 2, gy - 6, INK, 0.45, 'left', 10)
    // Smooth seeded heights, as a terrain grid has them.
    const height = (c: number, r: number) =>
      0.42 * Math.sin(c * 0.9 + 0.4) * Math.cos(r * 0.7 - 0.3) + 0.25 * Math.sin(c * 0.37 + r * 1.3) - 0.05
    // The probe wanders over the grid; cells near it light up.
    const px = (cols - 1) * (0.5 + 0.42 * Math.sin(t * 0.5)),
      py = (rows - 1) * (0.5 + 0.4 * Math.sin(t * 0.37 + 1))
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const x = gx + c * cw,
          y = gy + 20 + r * ch
        const near = Math.max(0, 1 - Math.hypot(c - px, r - py) / 1.6)
        // Faded toward the edges of the card, as if the grid runs on.
        const edge = Math.min(1, (c + 1) / 1.5, (cols - c) / 1.5, (rows - r) / 2)
        const v = height(c, r)
        const s = (v < 0 ? '−' : ' ') + Math.abs(v).toFixed(3)
        text(ctx, s, x, y, near > 0.35 ? ACC : INK, (0.22 + (v < 0 ? 0 : 0.18) + near * 0.8) * edge, 'center')
      }
    // The probe itself: a ring round the nearest cell.
    const c = Math.round(px),
      r = Math.round(py)
    ctx.beginPath()
    ctx.roundRect(gx + c * cw - cw / 2 + 4, gy + 20 + r * ch - ch / 2 + 2, cw - 8, ch - 4, 6)
    stroke(ctx, ACC, 0.8, 1)
  },
}

const CARDS: Record<string, Card> = { seed, weather, giant, scene, change, data }

/** Starts every card: each animates only while on screen. */
export function startFeatures() {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-feature]')) {
    const card = CARDS[canvas.dataset.feature!]
    if (!card) continue
    const ctx = canvas.getContext('2d')!
    let visible = false
    let frame = 0
    let started: number | undefined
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
      started ??= now
      card.draw(ctx, w, h, still.matches ? card.still : Math.max(0, now - started) / 1000)
      if (visible && !still.matches) frame = requestAnimationFrame(render)
    }
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible && !frame) frame = requestAnimationFrame(render)
    }).observe(canvas)
    new ResizeObserver(() => !frame && render()).observe(canvas)
  }
}
