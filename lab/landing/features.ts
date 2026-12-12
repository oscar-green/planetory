// Small, self-contained illustrations. No three.js or world generation on the landing page's critical path.
const TAU = Math.PI * 2
const INK = '232,228,220'
const ACC = '227,168,87'
const BG = '18,18,19'
const MONO = (size = 11) => `500 ${size}px ui-monospace, "SF Mono", Menlo, monospace`
const still = matchMedia('(prefers-reduced-motion: reduce)')
const SEA = '114,206,218'

const rgba = (c: string, a: number) => `rgba(${c},${Math.max(0, Math.min(1, a)).toFixed(3)})`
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

function sphere(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, light: string, shade: string) {
  const gradient = ctx.createRadialGradient(x - r * 0.5, y - r * 0.55, 0, x, y, r)
  gradient.addColorStop(0, light)
  gradient.addColorStop(0.85, shade)
  gradient.addColorStop(1, '#0b111c')
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fillStyle = gradient
  ctx.fill()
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

type Card = (ctx: CanvasRenderingContext2D, w: number, h: number, value: number, play: number) => void

// Trace plate boundaries in world space only when the seed changes.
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
let boundaries: ReturnType<typeof plates> | undefined
const seedCard: Card = (ctx, w, h, seed, play) => {
  const cx = w / 2,
    cy = h / 2
  const r = Math.min(w * 0.28, h * 0.39)
  if (boundaries?.seed !== seed) boundaries = plates(seed)
  const { sites, edges } = boundaries
  const spin = 0.6 + play * 0.4,
    lean = 0.35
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

  sphere(ctx, cx, cy, r, '#397987', '#122939')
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
  stroke(ctx, SEA, 0.27, 0.8)
  ctx.beginPath()
  trace(i => edges[i], edges.length)
  stroke(ctx, ACC, 1, 1.5)
  for (const site of sites) {
    const [x, y, z] = view(site)
    if (z <= 0) continue
    ctx.beginPath()
    ctx.arc(x, y, 1 + z * 1.6, 0, TAU)
    ctx.fillStyle = '#ffde9c'
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  stroke(ctx, INK, 0.6, 1)
}

/** A rising sun and the layers of air along a curved horizon. */
const weatherCard: Card = (ctx, w, h, degrees, play) => {
  const cx = w / 2,
    R = w * 1.05,
    cy = h * 0.62 + R
  const sunX = w * 0.62,
    sunY = h * 0.64 - degrees * 2.7
  const day = Math.max(0, Math.min(1, (degrees + 6) / 28))
  const sky = ctx.createRadialGradient(cx, cy, R, cx, cy, R + h * 0.62)
  sky.addColorStop(0, rgba(ACC, 0.7 - day * 0.45))
  sky.addColorStop(0.15, rgba('98,172,226', 0.24 + day * 0.55))
  sky.addColorStop(1, rgba('30,72,148', day * 0.32))
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)
  const glow = ctx.createRadialGradient(sunX, sunY, 5, sunX, sunY, 118)
  glow.addColorStop(0, '#fff2bf')
  glow.addColorStop(0.18, rgba('255,183,99', 0.65))
  glow.addColorStop(1, rgba(ACC, 0))
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)
  ctx.beginPath()
  ctx.arc(sunX, sunY, 11, 0, TAU)
  ctx.fillStyle = '#fff9de'
  ctx.fill()
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath()
    ctx.arc(cx, cy, R + i * 14, Math.PI, TAU)
    stroke(ctx, INK, 0.48 - i * 0.07, 1, [3, 5])
  }
  const next = stream(5)
  for (let i = 0; i < 55; i++) {
    const a = 1.5 * Math.PI - 0.65 + ((next() * 1.3 + play * (0.01 + next() * 0.025)) % 1.3)
    ctx.beginPath()
    ctx.arc(cx, cy, R + 3 + next() ** 2 * 24, a, a + 0.018 + next() * 0.11)
    stroke(ctx, INK, 0.22 + next() * 0.52, 1 + next() * 2)
  }
  const sea = ctx.createLinearGradient(0, cy - R, 0, h)
  sea.addColorStop(0, '#254358')
  sea.addColorStop(0.4, '#102133')
  sea.addColorStop(1, '#080e16')
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, TAU)
  ctx.fillStyle = sea
  ctx.fill()
  stroke(ctx, INK, 0.9, 1.4)
  for (let i = 0; i < 85; i++) {
    const y = next() * 56
    const x = sunX + (next() + next() - 1) * (16 + y * 1.4)
    ctx.fillStyle = rgba(ACC, (1 - y / 60) * 0.55)
    ctx.fillRect(x, cy - R + 4 + y, next() * 11, 1)
  }
}

const giantCard: Card = (ctx, w, h, degrees, play) => {
  const cx = w / 2,
    cy = h / 2
  const tilt = (-degrees * Math.PI) / 180
  const r = Math.min(h * 0.29, w * 0.18)
  const sx = -0.75,
    sy = -0.66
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
      stroke(ctx, ACC, a, f === 1.75 ? 4 : 1.3)
    }
  }
  ring('back')
  // The planet: a dark disc, its bands as wavy lines, the night side shaded away from the sun.
  ctx.save()
  sphere(ctx, cx, cy, r, '#f5cb91', '#704137')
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
    stroke(ctx, n % 2 ? INK : '96,43,32', 0.45, n % 2 ? 3 : 6)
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
  stroke(ctx, INK, 0.45, 0.8, [2, 5])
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
}

/** One shared scene graph, with the line of code that changes it. */
const sceneCard: Card = (ctx, w, h, added) => {
  const left = w / 2 - Math.min(118, w / 2 - 20)
  const right = w - left
  ctx.beginPath()
  ctx.roundRect(left, 20, right - left, 32, 7)
  ctx.fillStyle = '#0a0e14'
  ctx.fill()
  stroke(ctx, INK, 0.2, 1)
  text(ctx, '›', left + 12, 36, ACC, 1, 'left', 16)
  text(ctx, `scene.${added ? 'add' : 'remove'}(system.scene)`, left + 30, 36, INK, 1, 'left', 12)
  const names = ['scene', 'camera', 'sun', 'system.scene']
  const types = ['Scene', 'PerspectiveCamera', 'DirectionalLight', 'Scene']
  names.forEach((name, i) => {
    const y = 74 + 28 * i
    if (i) {
      ctx.beginPath()
      ctx.moveTo(left + 10, y - 19)
      ctx.lineTo(left + 10, y)
      ctx.lineTo(left + 26, y)
      stroke(ctx, INK, 0.45, 1)
    }
    const last = i === 3
    if (last && !added) {
      text(ctx, '—', left + 34, y, ACC, 0.9, 'left', 12)
      return
    }
    const color = last ? ACC : INK
    text(ctx, name, left + (i ? 34 : 4), y, color, 1, 'left', 12)
    text(ctx, types[i], right - 4, y, last ? ACC : SEA, 0.85, 'right', 11)
  })
}

/** Each wisp has a fixed threshold so the cover control reveals the same cloud field in both directions. */
const changeCard: Card = (ctx, w, h, cover, play) => {
  const cx = w / 2,
    cy = h / 2 - 10,
    r = h * 0.36
  sphere(ctx, cx, cy, r, '#388cb7', '#102446')
  ctx.save()
  ctx.clip()
  ctx.translate(cx, cy)
  ctx.rotate(-0.25)
  ctx.lineCap = 'round'
  const next = stream(42)
  for (let i = 0; i < 1400; i++) {
    const x = ((next() * 3 + play * 0.12) % 3) - 1.5,
      y = next() * 2 - 1
    const size = next(),
      threshold = next()
    if (threshold >= cover / 100) continue
    const latitude = y + 0.09 * Math.sin(8 * x + 8 * y) + 0.075 * Math.sin(15 * y - x)
    ctx.beginPath()
    ctx.ellipse(x * r, latitude * r, 2 + size * 10, 0.8 + size * 2.7, 0.3 * Math.sin(8 * x + 8 * y), 0, TAU)
    ctx.fillStyle = rgba(INK, (0.35 + 0.35 * size) * Math.max(0.15, 0.7 - 0.4 * (x + latitude)))
    ctx.fill()
  }
  ctx.restore()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  stroke(ctx, SEA, 0.8, 1.4)
  text(ctx, `"cloudCover": ${(cover / 100).toFixed(2)}`, cx, h - 15, INK, 0.9, 'center', 12)
}

/** A height field seen in profile, with one cross section picked out. */
const dataCard: Card = (ctx, w, h, row) => {
  const width = Math.min(w - 40, 300)
  for (let z = 0; z <= 24; z++) {
    const x0 = w / 2 - width * (0.18 + z / 75)
    const y0 = h * 0.53 + z * 2.8
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    for (let n = 0; n <= 100; n++) {
      const u = n / 100,
        v = z / 24
      const peak = (x: number, y: number) => Math.exp(-((u - x) ** 2 + (v - y) ** 2) * 28)
      const height = peak(0.29, 0.38) * 59 + peak(0.55, 0.53) * 95 + peak(0.78, 0.28) * 44
      const ridge = 1 + 0.09 * Math.sin(55 * u + 10 * v) + 0.05 * Math.cos(103 * u - 20 * v)
      ctx.lineTo(x0 + u * width * 0.68, y0 - height * ridge)
    }
    ctx.lineTo(x0 + width * 0.68, y0)
    ctx.lineTo(x0 + width * 0.68, y0 + 12)
    ctx.lineTo(x0, y0 + 12)
    ctx.closePath()
    ctx.fillStyle = z === row ? '#754d28' : '#102432'
    ctx.fill()
    stroke(ctx, z === row ? ACC : SEA, z === row ? 1 : 0.6, z === row ? 2 : 1)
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

export function startFeatures() {
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas[data-feature]')) {
    const name = canvas.dataset.feature!
    const draw = cards[name]
    const ctx = canvas.getContext('2d')
    if (!ctx || !draw) continue
    const box = canvas.parentElement!
    const controls = box.querySelector<HTMLElement>('.demo')!
    const input = controls.querySelector('input')
    const button = controls.querySelector('button')
    const output = controls.querySelector('output, span')!
    let value = input?.valueAsNumber ?? (name === 'seed' ? 1883 : 1)
    let visible = false,
      frame = 0,
      last = 0,
      play = 0,
      hover = false
    const animate = () => hover && !still.matches && ['seed', 'weather', 'giant', 'change'].includes(name)
    const wake = () => {
      if (visible && !frame) frame = requestAnimationFrame(render)
    }
    const render = (now: number) => {
      frame = 0
      if (!visible) return
      if (last && animate()) play += Math.min(0.05, (now - last) / 1000)
      last = animate() ? now : 0
      const dpr = Math.min(2, devicePixelRatio)
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const stars = stream(72)
      for (let i = 0; i < 95; i++) {
        ctx.fillStyle = rgba(INK, stars() * 0.6)
        const size = 0.6 + stars()
        ctx.fillRect(stars() * w, stars() * h, size, size)
      }
      draw(ctx, w, h, value, play)
      if (animate()) wake()
    }
    function update() {
      if (input) {
        value = input.valueAsNumber
        const unit = name === 'change' ? '%' : name === 'data' ? '' : '°'
        output.textContent = value + unit
        input.setAttribute('aria-valuetext', output.textContent)
        const min = Number(input.min)
        input.style.setProperty('--fill', ((value - min) / (Number(input.max || 100) - min)) * 100 + '%')
      } else if (name === 'seed') output.textContent = 'seed ' + value
      else if (button) {
        button.textContent = value ? 'Remove planet' : 'Add planet'
        output.textContent = value ? '3 objects' : '2 objects'
      }
      wake()
    }
    if (input) {
      input.addEventListener('input', update)
      // The drawing doubles as a wider track. Leave vertical gestures to page scrolling.
      const scrub = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect()
        const t = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
        const min = Number(input.min)
        input.valueAsNumber = min + t * (Number(input.max || 100) - min)
        update()
      }
      canvas.addEventListener('pointerdown', event => {
        if (event.button !== 0) return
        canvas.setPointerCapture(event.pointerId)
        if (event.pointerType !== 'touch') scrub(event)
      })
      canvas.addEventListener('pointermove', event => {
        if (canvas.hasPointerCapture(event.pointerId)) scrub(event)
      })
      canvas.addEventListener('pointerup', event => {
        if (canvas.hasPointerCapture(event.pointerId)) scrub(event)
      })
    } else if (button) canvas.addEventListener('click', () => button.click())
    button?.addEventListener('click', () => {
      value = name === 'seed' ? (value * 73 + 17) % 10000 : 1 - value
      update()
    })
    box.addEventListener('pointerenter', event => {
      hover = event.pointerType !== 'touch'
      wake()
    })
    box.addEventListener('pointerleave', () => {
      hover = false
      last = 0
    })
    still.addEventListener('change', wake)
    canvas.classList.add('ready')
    controls.hidden = false
    update()
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      last = 0
      wake()
    }).observe(canvas)
    new ResizeObserver(wake).observe(canvas)
  }
}
