// Small, self-contained illustrations. No three.js or world generation on the landing page's critical path.
const TAU = Math.PI * 2
const INK = '232,228,220'
const ACC = '227,168,87'
const BG = '25,25,26'
const MONO = (size = 11) => `500 ${size}px ui-monospace, "SF Mono", Menlo, monospace`
const still = matchMedia('(prefers-reduced-motion: reduce)')

const rgba = (c: string, a: number) => `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`

// Use the pointer as a light on the ink, leaving the space between lines untouched.
type Ink = string | { x: number; y: number; strength: number }
function paint(ctx: CanvasRenderingContext2D, ink: Ink, opacity: number) {
  if (typeof ink === 'string') return rgba(ink, opacity)
  // Some paths (e.g. the giant's bands) are drawn in a rotated coordinate system.
  const transform = ctx.getTransform()
  const scale = Math.hypot(transform.a, transform.b)
  const { x, y } = transform.inverse().transformPoint({ x: ink.x * scale, y: ink.y * scale })
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, 126)
  const light = ink.strength
  // Fade both colour and brightness back to the original ink on exit.
  const tint = `${232 + 18 * light},${228 - 47 * light},${220 - 122 * light}`
  gradient.addColorStop(0, rgba(tint, opacity + (1 - opacity) * 0.84 * light))
  gradient.addColorStop(0.38, rgba(tint, opacity + (1 - opacity) * 0.48 * light))
  gradient.addColorStop(1, rgba(INK, opacity))
  return gradient
}
function text(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  c: Ink,
  a: number,
  align: CanvasTextAlign = 'left',
  size = 11,
) {
  ctx.font = MONO(size)
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillStyle = paint(ctx, c, a)
  ctx.fillText(s, x, y)
}
function stroke(ctx: CanvasRenderingContext2D, c: Ink, a: number, w: number, dash: number[] = []) {
  ctx.strokeStyle = paint(ctx, c, a)
  ctx.lineWidth = w
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}

function pill(ctx: CanvasRenderingContext2D, ink: Ink, x: number, y: number, w: number, h: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, h / 2)
  ctx.fillStyle = rgba(BG, 1)
  ctx.fill()
  stroke(ctx, ink, 0.22, 1)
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

type Card = (ctx: CanvasRenderingContext2D, w: number, h: number, hover: number, ink: Ink) => void

// Trace plate boundaries in world space once. Hovering only turns the view.
function plates(seed: number) {
  const next = stream(seed)
  const sites: V3[] = []
  for (let s = 0; s < 13; s++) {
    const z = next() * 2 - 1,
      a = next() * TAU,
      q = Math.sqrt(1 - z * z)
    sites.push([q * Math.cos(a), z, q * Math.sin(a)])
  }
  const edges: (V3 | undefined)[] = []
  for (let m = 0; m < sites.length; m++)
    for (let n = m + 1; n < sites.length; n++) {
      const A = sites[m],
        B = sites[n]
      const normal = norm([A[0] - B[0], A[1] - B[1], A[2] - B[2]])
      const u = norm(cross(normal, Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
      const v = cross(normal, u)
      for (let step = 0; step <= 220; step++) {
        const a = (step / 220) * TAU
        const p: V3 = [0, 1, 2].map(q => u[q] * Math.cos(a) + v[q] * Math.sin(a)) as V3
        const d = dot(A, p)
        if (sites.every((S, q) => q === m || q === n || dot(S, p) <= d)) edges.push(p)
        else if (edges.at(-1)) edges.push(undefined)
      }
      edges.push(undefined)
    }
  return { seed, sites, edges }
}
const seed = 1883
const boundaries = plates(seed)
const seedCard: Card = (ctx, w, h, hover, ink) => {
  const wide = w > 440 && h > 250
  const r = wide ? w * 0.315 : Math.min(w * 0.4, 130)
  const cx = wide ? w * 0.8 : w * 0.56
  const cy = wide ? h * 0.64 : h * 0.93
  const { sites, edges } = boundaries
  const spin = 0.5 + hover * 0.18,
    lean = 0.63
  const cs = Math.cos(spin),
    sn = Math.sin(spin),
    tc = Math.cos(lean),
    ts = Math.sin(lean)
  const view = ([px, py, pz]: V3) => {
    const X = px * cs - pz * sn,
      Z = px * sn + pz * cs
    return [cx + X * r, cy - (py * tc - Z * ts) * r, py * ts + Z * tc] as const
  }
  const trace = (point: (s: number) => V3 | undefined, steps: number) => {
    let on = false
    for (let s = 0; s < steps; s++) {
      const p = point(s)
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
  ctx.arc(cx, cy, r + 14, 0, TAU)
  stroke(ctx, ink, 0.14, 1, [2, 5])
  ctx.beginPath()
  for (let n = 0; n < 8; n++) {
    const angle = (Math.PI * n) / 8
    trace(n => {
      const a = (n / 120) * TAU
      return [Math.cos(a) * Math.cos(angle), Math.sin(a), Math.cos(a) * Math.sin(angle)]
    }, 121)
  }
  for (let n = -3; n <= 3; n++) {
    const lat = (Math.PI * n) / 8
    trace(n => {
      const a = (n / 120) * TAU
      return [Math.cos(a) * Math.cos(lat), Math.sin(lat), Math.sin(a) * Math.cos(lat)]
    }, 121)
  }
  stroke(ctx, ink, 0.17, 0.8)
  ctx.beginPath()
  trace(i => edges[i], edges.length)
  stroke(ctx, ink, 0.55 + hover * 0.25, 1)
  for (const site of sites) {
    const [x, y, z] = view(site)
    if (z <= 0) continue
    ctx.beginPath()
    ctx.arc(x, y, 1 + z * 1.6, 0, TAU)
    ctx.fillStyle = rgba(ACC, 0.96)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  stroke(ctx, ink, 0.32, 1)
  const x = wide ? w * 0.56 : w * 0.24,
    y = wide ? h * 0.32 : 44
  pill(ctx, ink, x, y - 15, 124, 30)
  text(ctx, 'seed', x + 16, y, INK, 0.65)
  text(ctx, String(seed), x + 107, y, ACC, 1, 'right')
}

const weatherCard: Card = (ctx, w, h, hover, ink) => {
  // A horizon: the top of a very large planet, its centre far below the card.
  const R = w * 0.92
  const cx = w / 2,
    cy = h * 0.56 + R
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, TAU)
  ctx.fillStyle = rgba('24,24,25', 1)
  ctx.fill()
  stroke(ctx, ink, 0.75, 1.2)
  // The air: an even glow, brightest where the sunlight comes through.
  const glow = ctx.createRadialGradient(cx, cy, R, cx, cy, R + 70)
  glow.addColorStop(0, rgba(ACC, 0.07))
  glow.addColorStop(1, rgba(ACC, 0))
  ctx.beginPath()
  ctx.arc(cx, cy, R + 70, 0, TAU)
  ctx.arc(cx, cy, R, 0, TAU, true)
  ctx.fillStyle = glow
  ctx.fill()
  const sunX = w * (0.65 - 0.08 * hover)
  const sunY = cy - Math.sqrt(R * R - (sunX - cx) ** 2)
  const spot = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 130)
  spot.addColorStop(0, rgba(ACC, 0.11 + 0.12 * hover))
  spot.addColorStop(1, rgba(ACC, 0))
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, R + 130, 0, TAU)
  ctx.arc(cx, cy, R, 0, TAU, true)
  ctx.clip()
  ctx.fillStyle = spot
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
  for (let s = 1; s <= 3; s++) {
    ctx.beginPath()
    ctx.arc(cx, cy, R + s * 18, Math.PI * 1.2, Math.PI * 1.8)
    stroke(ctx, ink, 0.45 - s * 0.1 + 0.08 * hover, 0.8, s === 1 ? [] : [2, 3 + s * 2])
  }
  ctx.beginPath()
  ctx.arc(sunX, sunY - 22, 10, 0, TAU)
  stroke(ctx, ACC, 0.9, 1)
  ctx.beginPath()
  ctx.arc(sunX, sunY - 22, 15, 0, TAU)
  stroke(ctx, ACC, 0.56, 1, [1, 4])
  // Clouds: short arcs low in the air, drifting at their own speeds while the card plays.
  const next = stream(5)
  for (let s = 0; s < 14; s++) {
    const height = 4 + next() * 12,
      len = 0.02 + next() * 0.04,
      speed = 0.012 + next() * 0.02
    const a0 = Math.PI * 1.5 - 0.42 + ((next() * 0.84 + hover * speed * 2) % 0.84)
    ctx.beginPath()
    ctx.arc(cx, cy, R + height, a0, a0 + len)
    stroke(ctx, ink, 0.55, 1.4)
  }
  for (let n = 1; n < 9 && n * 12 < R; n++) {
    ctx.beginPath()
    ctx.arc(cx, cy, R - 12 * n, Math.PI, TAU)
    stroke(ctx, ink, 0.13, 1)
  }
}

const giantCard: Card = (ctx, w, h, hover, ink) => {
  const cx = w / 2,
    cy = h * 0.49
  const r = Math.min(w * 0.21, 63)
  const tilt = -0.42
  const sx = -0.75,
    sy = -0.66
  const play = hover * 0.45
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
      stroke(ctx, f === 1.75 ? ACC : ink, a * 0.72, 1)
    }
  }
  ring('back')
  // The planet: a dark disc, its bands as wavy lines, the night side shaded away from the sun.
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  ctx.fillStyle = rgba(BG, 1)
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
    stroke(ctx, ink, 0.26, 1)
  })
  const storm = (((play * 10 + r) % (2.4 * r)) - 1.2 * r) * 0.95
  ctx.beginPath()
  ctx.ellipse(storm, 0.4 * r, r * 0.16, r * 0.08, 0, 0, TAU)
  stroke(ctx, ink, 0.7, 1)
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
  ctx.beginPath()
  ctx.ellipse(cx, cy, orbit, orbit * 0.28, tilt, 0, TAU)
  stroke(ctx, ink, 0.2, 0.8, [2, 5])
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  stroke(ctx, ink, 0.35, 1)
  ctx.beginPath()
  ctx.arc(cx, cy, r, sunAngle - 1.5, sunAngle + 1.5)
  stroke(ctx, ink, 0.7, 1)
  ring('front')
  // The moon stays on the near side of its orbit during the short hover transition.
  ctx.beginPath()
  ctx.arc(mx, my, 5, 0, TAU)
  ctx.fillStyle = rgba(BG, 1)
  ctx.fill()
  stroke(ctx, ink, 0.5, 1)
  ctx.beginPath()
  ctx.arc(mx, my, 5, sunAngle - 1.4, sunAngle + 1.4)
  stroke(ctx, ink, 1, 1.6)
}

const sceneCard: Card = (ctx, w, h, hover, ink) => {
  const x = w / 2 - 94,
    y = 34
  pill(ctx, ink, x - 12, y - 15, 212, 30)
  text(ctx, '›', x, y, ACC, 0.9, 'left', 15)
  text(ctx, 'scene.add(system.scene)', x + 16, y, INK, 0.76 + hover * 0.2)
  const rows: [string, string][] = [
    ['scene', ''],
    ['camera', 'PerspectiveCamera'],
    ['ship', 'Mesh'],
    ['sun', 'DirectionalLight'],
    ['system.scene', 'Scene'],
  ]
  const added = 0.8 + 0.2 * hover
  rows.forEach(([name, kind], n) => {
    const ry = y + 44 + n * 24
    const last = n === rows.length - 1
    const a = last ? added : 1

    const indent = n === 0 ? 0 : 18
    if (n > 0) {
      ctx.beginPath()
      ctx.moveTo(x + 4, ry - 24 + (n === 1 ? 8 : 0))
      ctx.lineTo(x + 4, ry)
      ctx.lineTo(x + indent - 2, ry)
      stroke(ctx, ink, 0.25 * a, 1)
    }
    const shift = last ? (1 - added) * 10 : 0
    text(ctx, name, x + indent + 4 + shift, ry, last ? ACC : ink, (last ? 1 : 0.8) * a)
    text(ctx, kind, x + 182 + shift, ry, last ? ACC : ink, (last ? 0.9 : 0.5) * a, 'right', 10)
  })
}

const changeCard: Card = (ctx, w, h, hover, ink) => {
  const cover = 0.4 + 0.2 * hover
  const x0 = w / 2 - 90
  const y = 48
  // The world as JSON, the changed line lit.
  const lines: [string, string, boolean][] = [
    ['{', '', false],
    ['  "kind": ', '"islands",', false],
    ['  "seed": ', '42,', false],
    ['  "cloudCover": ', `${cover.toFixed(2)},`, true],
    ['  "moons": ', '1', false],
    ['}', '', false],
  ]

  for (let n = 2; n >= 0; n--) {
    ctx.beginPath()
    ctx.roundRect(x0 - 12 + n * 8, y - 10 - n * 7, 204 - n * 16, lines.length * 20 + 12, 8)
    ctx.fillStyle = rgba(BG, 1)
    ctx.fill()
    stroke(ctx, ink, 0.19 - n * 0.05, 1)
  }
  lines.forEach(([key, value, lit], n) => {
    const ly = y + 6 + n * 20
    if (lit) {
      ctx.fillStyle = rgba(ACC, 0.06 + 0.08 * hover)
      ctx.fillRect(x0 - 11, ly - 9, 202, 18)
    }
    text(ctx, key, x0, ly, ink, 0.65)
    ctx.font = MONO()
    text(ctx, value, x0 + ctx.measureText(key).width, ly, lit ? ACC : ink, lit ? 1 : 0.8)
  })
}

const dataCard: Card = (ctx, w, h, hover, ink) => {
  // Heights on the left fade into the cross sections on the right.
  const wide = w > 440
  if (wide) {
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 5; j++) {
        const v = 0.42 * Math.sin(i * 0.9 + 0.4) * Math.cos(j * 0.7 - 0.3)
        text(ctx, v.toFixed(3), 24 + j * 52, 37 + i * 23, ink, (0.45 - 0.08 * j) * (v > 0 ? 1 : 0.6), 'left', 11)
      }
    }
  }
  const width = wide ? w * 0.66 : w * 0.95
  const cx = wide ? w * 0.7 : w / 2
  for (let z = 0; z <= 24; z++) {
    const x0 = cx - width * (0.18 + z / 75)
    const y0 = h * 0.64 + z * 2.8
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    for (let n = 0; n <= 100; n++) {
      const u = n / 100,
        v = z / 24
      const peak = (x: number, y: number) => Math.exp(-((u - x) ** 2 + (v - y) ** 2) * 28)
      const height = peak(0.29, 0.38) * 59 + peak(0.55, 0.53) * 95 + peak(0.78, 0.28) * 44
      const ridge = 1 + 0.09 * Math.sin(55 * u + 10 * v) + 0.05 * Math.cos(103 * u - 20 * v)
      ctx.lineTo(x0 + u * width * 0.68, y0 - height * ridge * (1 + hover * 0.085))
    }
    ctx.lineTo(x0 + width * 0.68, y0)
    ctx.lineTo(x0 + width * 0.68, y0 + 12)
    ctx.lineTo(x0, y0 + 12)
    ctx.closePath()
    ctx.fillStyle = z === 14 ? '#362d21' : rgba(BG, 1)
    ctx.fill()
    stroke(ctx, z === 14 ? ACC : ink, z === 14 ? 0.85 : 0.22 + hover * 0.12, 1)
  }
}

const cards: Record<string, Card> = {
  seed: seedCard,
  weather: weatherCard,
  giant: giantCard,
  scene: sceneCard,
  change: changeCard,
  data: dataCard,
}

// A short transition on hover. The drawings rest on touch screens and with reduced motion.
export function startFeatures() {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-feature]')) {
    const draw = cards[canvas.dataset.feature!]
    const ctx = canvas.getContext('2d')
    if (!draw || !ctx) continue
    const box = canvas.parentElement!
    let pointer: PointerEvent | undefined
    let hover = 0,
      target = 0,
      frame = 0,
      last = 0
    const render = (now: number) => {
      frame = 0
      const step = last ? Math.min(1, (now - last) / 450) : 0
      hover = still.matches ? 0 : hover + Math.max(-step, Math.min(step, target - hover))
      const dpr = Math.min(2, devicePixelRatio)
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (!w || !h) return
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const amount = hover * hover * (3 - 2 * hover)
      let ink: Ink = INK
      if (pointer && amount > 0) {
        const rect = canvas.getBoundingClientRect()
        ink = { x: pointer.clientX - rect.left, y: pointer.clientY - rect.top, strength: amount }
      }
      draw(ctx, w, h, amount, ink)
      last = 0
      if (!still.matches && hover !== target) {
        last = now
        frame = requestAnimationFrame(render)
      }
    }
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(render)
    }
    const follow = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || still.matches) return
      pointer = event
      target = 1
      wake()
    }
    box.addEventListener('pointerenter', follow)
    box.addEventListener('pointermove', follow)
    box.addEventListener('pointerleave', () => {
      target = 0
      wake()
    })
    still.addEventListener('change', wake)
    new ResizeObserver(wake).observe(canvas)
  }
}
