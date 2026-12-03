import './wizard.css'
import { kindBody, resolveWorld, WORLD_KINDS, worldKind, type WorldDescription } from 'planetory'
import { icon, type IconName } from '../icons.js'
import {
  ACC,
  BG,
  biomeShares,
  blendTurn,
  clamp01,
  drawAxis,
  drawGlobe,
  drawLayer,
  drawSheetLayer,
  ease,
  GlobeMap,
  INK,
  label,
  placeLeaders,
  poseTurn,
  prepare,
  rgba,
  rotX,
  sheetFrame,
  sheetLabelPoint,
  SheetMap,
  type Pose,
  type Prepared,
} from './draw.js'
import {
  layersFor,
  optionsOf,
  selected,
  choose,
  stepsFor,
  withSeed,
  wizardQuery,
  type LayerId,
  type Step,
  type StepId,
  type WizardAddress,
} from './steps.js'
import type { WizardRequest, WizardResult } from './worker.js'

/*
 * The wizard: one front door that explains how a planet is made, one layer at
 * a time, from the real data of the world being made. Each layer step is an
 * engineering plate (one globe, layer by layer), "All layers" is a stack of
 * map sheets, and the reveal rolls the sheets into the globe the editor is
 * already rendering behind it.
 */

/** What the wizard needs from the editor underneath it. */
export type EditorBridge = {
  /** Start preparing this world in the editor's hidden frame, framed as the reveal ends. */
  prepare(world: WorldDescription): void
  /** True once the editor shows this world, prepared and drawn. */
  ready(world: WorldDescription): boolean
  /** The editor's planet disc on the page, in CSS pixels. */
  disc(): { x: number; y: number; r: number }
  /** Leave the wizard: the editor takes over with this world, in a new history entry or in place of the current one. */
  open(world: WorldDescription, replace: boolean): void
}

const TILT = 1.3
const SHEET_PERSPECTIVE = 1 / 11
const REVEAL_MS = 2900
const FADE_MS = 520
const DRAW_IN_MS = 1100

const SEED_LINE = 'Planetory builds whole planets from a seed: plates, terrain, climate, water, air and weather, then renders them live.'
const LONG_TITLES: Record<LayerId, string> = {
  seed: 'Kind and seed',
  plates: 'Tectonic plates',
  terrain: 'Terrain',
  climate: 'Climate and biomes',
  water: 'Oceans and rivers',
  light: 'Sunlight and night',
  air: 'Atmosphere',
  weather: 'Wind and weather',
  orbit: 'Moons and rings',
  bands: 'Cloud bands',
  flow: 'Flow',
  storms: 'Storms',
}

const SHORT_TITLES: Record<LayerId, string> = {
  seed: 'Seed',
  plates: 'Plates',
  terrain: 'Terrain',
  climate: 'Climate',
  water: 'Water',
  light: 'Light',
  air: 'Air',
  weather: 'Weather',
  orbit: 'Moons',
  bands: 'Bands',
  flow: 'Flow',
  storms: 'Storms',
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string | boolean | number>> = {},
  ...children: (Node | string | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue
    if (key === 'class') node.className = String(value)
    else if (key === 'text') node.textContent = String(value)
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children) if (child !== undefined && child !== false) node.append(child)
  return node
}
function button(text: string, iconName: IconName | undefined, action: () => void, props: Record<string, string | boolean> = {}) {
  const b = el('button', { type: 'button', ...props }, iconName ? icon(iconName) : undefined, text ? el('span', { text }) : undefined)
  if (!text) b.setAttribute('aria-label', String(props.title ?? ''))
  b.onclick = action
  return b
}
const pct = (x: number) => `${Math.round(x * 100)}%`
const deg = (x: number) => `${Math.round((x * 180) / Math.PI)}°`
const worldKey = (world: WorldDescription) => JSON.stringify(world)

/** The numbers a layer's legend row shows: real values from this world. */
export function layerNumbers(id: LayerId, p: Prepared | undefined, world: WorldDescription): string[] {
  const kind = worldKind(world.kind)!
  if (id === 'seed') {
    const style = kind.styles.find(s => s.id === world.style) ?? kind.styles[0]
    return [`${kind.label}${kind.styles.length > 1 ? ` · ${style.label}` : ''}`, `seed ${world.seed}`]
  }
  if (!p) return ['…']
  const b = p.blueprint
  const resolved = resolveWorld(world)
  switch (id) {
    case 'light': {
      const azimuth = world.sunAzimuth ?? resolved.defaults.sunAzimuth,
        elevation = world.sunElevation ?? resolved.defaults.sunElevation
      return [
        `axis tilt ${deg(b.axis.tilt)} · sun ${Math.round(azimuth)}°, ${Math.round(elevation)}° up`,
        `one day ${Math.round((Math.PI * 2) / b.axis.spinRate)} s`,
      ]
    }
    case 'air':
      return [`scale height ${(b.air.scaleHeight * 100).toFixed(1)}% of radius`, `density ${b.air.density.toFixed(2)} × Earth-like`]
    case 'orbit': {
      const moons = b.moons.length,
        bands = b.rings.length
      return [
        `${moons} moon${moons === 1 ? '' : 's'} · ${bands ? `${bands} ring band${bands === 1 ? '' : 's'}` : 'no rings'}`,
        moons
          ? `orbits ${b.moons.map(m => m.orbit.toFixed(1)).join(', ')} radii`
          : bands
            ? `rings ${b.rings[0].inner.toFixed(2)}–${b.rings[bands - 1].outer.toFixed(2)} radii`
            : 'nothing in orbit',
      ]
    }
  }
  if (b.body === 'solid') {
    switch (id) {
      case 'plates': {
        const continental = b.plates.continental.reduce((a, c) => a + c, 0)
        const e = b.plates.edges
        return [`${b.plates.count} plates · ${continental} continental`, `edges ${pct(e.convergent)} closing · ${pct(e.divergent)} parting`]
      }
      case 'terrain':
        return [
          `sea level ${b.seaLevel.toFixed(2)} · land ${pct(b.landShare)}`,
          `${p.summits.length} summits · highest +${(p.summits[0]?.[2] ?? 0).toFixed(2)}`,
        ]
      case 'climate': {
        const shares = biomeShares(b).filter(s => s.share > 0.005)
        return [
          shares
            .slice(0, 3)
            .map(s => `${s.name} ${pct(s.share)}`)
            .join(' · '),
          shares
            .slice(3, 6)
            .map(s => `${s.name} ${pct(s.share)}`)
            .join(' · ') || 'one biome',
        ]
      }
      case 'water': {
        const rivers = b.drainage.rivers.starts.length - 1,
          lakes = b.drainage.lakes.starts.length - 1
        const ice = world.ice ?? resolved.defaults.ice
        return [
          `${rivers} rivers · ${lakes} lakes`,
          `basins hold ${world.liquid ?? resolved.style.look.liquid} · glacier ice ${ice.toFixed(2)}`,
        ]
      }
      case 'weather': {
        const cyclones = b.weather.storms.filter(s => s.kind === 'cyclone').length,
          lows = b.weather.storms.length - cyclones
        return [
          `cloud cover ${pct(b.weather.cloudCover)} · storminess ${b.weather.storminess.toFixed(2)}`,
          `${cyclones} cyclone${cyclones === 1 ? '' : 's'} · ${lows} low${lows === 1 ? '' : 's'}`,
        ]
      }
    }
  } else {
    switch (id) {
      case 'bands': {
        const east = b.jets.filter(j => j.direction > 0).length
        return [`${b.bands} bands · contrast ${b.contrast.toFixed(2)}`, `${b.jets.length} jets: ${east} east, ${b.jets.length - east} west`]
      }
      case 'flow':
        return [`turbulence ${b.turbulence.toFixed(2)}`, `fastest jet ${Math.max(...b.jets.map(j => j.speed)).toFixed(2)} rad per run`]
      case 'storms': {
        const largest = Math.max(0, ...b.storms.map(s => (s.size?.east ?? s.radius) * 2))
        return [`${b.storms.length} storm${b.storms.length === 1 ? '' : 's'}`, `largest ${deg(largest)} across`]
      }
    }
  }
  return []
}

export function createWizard(root: HTMLElement, editor: EditorBridge) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const still = () => reduced.matches

  /* ---------------------------------------------------------------- DOM --- */
  const rail = el('nav', { class: 'wz-rail', 'aria-label': 'Steps' })
  const layersButton = button('All layers', 'parameters', () => go('layers'), {
    class: 'wz-layers',
    title: 'Every layer as a stack of map sheets',
  })
  const skipButton = button('Skip to editor', 'next', () => leave(), { class: 'wz-skip', title: 'Open this planet in the editor now' })
  const head = el(
    'header',
    { class: 'wz-head' },
    el(
      'div',
      { class: 'wz-brand' },
      icon('world'),
      el('strong', { text: 'Planetory' }),
      el('span', { class: 'wz-sub', text: 'How a planet is made' }),
    ),
    rail,
    el('div', { class: 'wz-actions' }, layersButton, skipButton),
  )
  const canvas = el('canvas', { class: 'wz-canvas', role: 'img' })
  const busy = el(
    'span',
    { class: 'wz-busy', role: 'status', 'aria-live': 'polite', hidden: true },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { text: 'Drawing…' }),
  )
  const card = el('section', { class: 'wz-card', 'aria-live': 'polite' })
  const stage = el('div', { class: 'wz-stage' }, canvas, busy, card)
  root.classList.add('wizard')
  root.replaceChildren(head, stage)
  const ctx = canvas.getContext('2d')!
  const context = document.createElement('canvas')
  const cctx = context.getContext('2d')!

  /* -------------------------------------------------------------- state --- */
  let address: WizardAddress | undefined
  let steps: Step[] = [],
    layers: LayerId[] = []
  let shown: Prepared | undefined,
    shownKey = ''
  let stepStarted = 0,
    dataStarted = 0,
    viewStarted = 0,
    contextKey = '',
    raf = 0,
    isOpen = false
  let reveal: { start: number; ready?: number; left?: boolean } | undefined
  /** Smoothed globe radius on the plate (it shrinks to fit orbits). */
  let radius = 0
  const cache = new Map<string, Prepared>()
  const metrics: {
    firstGraticule?: number
    firstData?: number
    redraws: number[]
    curl: number[]
    curlDraw: number[]
    blueprint: number[]
    opened: number
  } = {
    redraws: [],
    curl: [],
    curlDraw: [],
    blueprint: [],
    opened: 0,
  }
  ;(window as unknown as { planetoryWizard: unknown }).planetoryWizard = {
    metrics,
    state: () => ({
      step: address?.step,
      shown: shownKey === worldKey(address?.world ?? ({} as WorldDescription)),
      revealing: Boolean(reveal),
    }),
  }
  let choiceAt = 0

  /* ------------------------------------------------------------- worker --- */
  let worker: Worker | undefined,
    inFlight: { id: number; key: string } | undefined,
    queued: WorldDescription | undefined,
    requestId = 0
  function request(world: WorldDescription) {
    const key = worldKey(world)
    const hit = cache.get(key)
    if (hit) {
      show(hit, key)
      return
    }
    if (inFlight?.key === key) return
    if (inFlight) {
      queued = world
      updateBusy()
      return
    }
    worker ??= createWorker()
    inFlight = { id: ++requestId, key }
    worker.postMessage({ id: inFlight.id, world } satisfies WizardRequest)
    updateBusy()
  }
  function createWorker() {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (event: MessageEvent<WizardResult>) => {
      const result = event.data
      if (!inFlight || result.id !== inFlight.id) return
      const key = inFlight.key
      inFlight = undefined
      if ('error' in result) console.error('Blueprint failed', result.error)
      else {
        metrics.blueprint.push(result.timings.blueprint + result.timings.art)
        const prepared = prepare(result.blueprint, result.art)
        cache.set(key, prepared)
        if (cache.size > 8) cache.delete(cache.keys().next().value!)
      }
      const next = queued
      queued = undefined
      if (next && worldKey(next) !== key) request(next)
      const current = address && worldKey(address.world)
      if (current && cache.has(current)) show(cache.get(current)!, current)
      updateBusy()
    }
    return w
  }
  function show(prepared: Prepared, key: string) {
    if (key === shownKey) return
    const first = !shown
    shown = prepared
    shownKey = key
    if (first) metrics.firstData ??= performance.now() - metrics.opened
    if (choiceAt) {
      // Measured at the next drawn frame.
      const at = choiceAt
      choiceAt = 0
      requestAnimationFrame(() => metrics.redraws.push(performance.now() - at))
    }
    dataStarted = performance.now()
    contextKey = ''
    updateBusy()
    invalidate()
  }
  function updateBusy() {
    const waiting = Boolean(address && worldKey(address.world) !== shownKey)
    busy.hidden = !waiting || Boolean(reveal)
  }

  /* --------------------------------------------------------- navigation --- */
  const index = () => steps.findIndex(s => s.id === address?.step)
  const mode = (): 'plate' | 'sheets' | 'reveal' =>
    address?.step === 'layers' ? 'sheets' : address?.step === 'reveal' ? 'reveal' : 'plate'
  function url(a: WizardAddress) {
    return `${location.pathname}?${wizardQuery(a)}`
  }
  function go(step: StepId, push = true) {
    if (!address || step === address.step) return
    const previous = mode()
    address = { ...address, step }
    if (push) history.pushState(null, '', url(address))
    enter(previous)
  }
  function setWorld(world: WorldDescription) {
    if (!address) return
    choiceAt = performance.now()
    const kindChanged = world.kind !== address.world.kind
    address = { ...address, world }
    history.replaceState(null, '', url(address))
    if (kindChanged) {
      steps = stepsFor(world)
      layers = layersFor(world).map(s => s.id as LayerId)
    }
    request(world)
    maybePrepare()
    renderCard()
    renderRail()
    invalidate()
  }
  /** The editor prepares the real planet while the last steps are read. */
  function maybePrepare() {
    if (!address) return
    const last = layers.length - 1
    if (index() >= last) editor.prepare(address.world)
  }
  function enter(previous?: ReturnType<typeof mode>) {
    stepStarted = performance.now()
    if (mode() !== previous) viewStarted = stepStarted
    contextKey = ''
    if (mode() === 'reveal') startReveal()
    else reveal = undefined
    maybePrepare()
    renderCard()
    renderRail()
    updateBusy()
    invalidate()
  }
  function leave() {
    if (!address) return
    const world = address.world
    // After the reveal the editor replaces it in history, so Back returns to All layers, not to another curl.
    const replace = address.step === 'reveal'
    reveal = undefined
    editor.open(world, replace)
  }

  /* --------------------------------------------------------------- card --- */
  function renderRail() {
    rail.replaceChildren()
    steps.forEach((step, k) => {
      if (step.id === 'reveal') return
      const b = button(step.short, undefined, () => go(step.id), {
        class: step.id === address?.step ? 'current' : k < index() ? 'done' : '',
        'aria-current': step.id === address?.step ? 'step' : false,
        title: step.title,
      })
      b.prepend(el('small', { text: String(k + 1).padStart(2, '0') }))
      rail.append(b)
    })
    layersButton.hidden = address?.step === 'layers'
  }
  function renderCard() {
    if (!address) return
    const step = steps[index()]
    const world = address.world
    card.replaceChildren()
    card.classList.toggle('first', step.id === 'seed')
    card.hidden = step.id === 'reveal'
    if (step.id === 'reveal') return
    const total = steps.length - 1
    card.append(
      el('p', { class: 'wz-count', text: `${String(index() + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')} · ${step.short}` }),
    )
    if (step.id === 'seed') card.append(el('h1', { class: 'wz-hero', text: SEED_LINE }))
    card.append(el('h2', { text: step.title }), el('p', { class: 'wz-text', text: step.text }))
    for (const choice of step.choices) {
      if ('seed' in choice) {
        const input = el('input', {
          type: 'number',
          min: 0,
          max: 4294967295,
          step: 1,
          value: world.seed,
          'aria-label': choice.label,
          id: `wz-seed-${step.id}`,
        })
        input.onchange = () => setWorld(withSeed(world, Number(input.value)))
        card.append(
          el(
            'div',
            { class: 'wz-choice' },
            el('label', { for: input.id, text: choice.label }),
            el(
              'div',
              { class: 'wz-seed' },
              button('', 'prev', () => setWorld(withSeed(world, world.seed - 1)), { title: 'Previous seed' }),
              input,
              button('', 'next', () => setWorld(withSeed(world, world.seed + 1)), { title: 'Next seed' }),
              button('Random', 'dice', () => setWorld(withSeed(world, crypto.getRandomValues(new Uint32Array(1))[0])), {
                title: 'Random seed',
              }),
            ),
          ),
        )
        continue
      }
      const options = optionsOf(world, choice)
      if (options.length < 2) continue
      const current = selected(world, choice.id)
      const group = el('div', {
        class: `wz-options${choice.id === 'kind' ? ' kinds' : ''}`,
        role: 'radiogroup',
        'aria-label': choice.label,
      })
      for (const option of options) {
        const on = option.id === current
        const isKind = choice.id === 'kind'
        const b = button(option.label, isKind ? (option.id as IconName) : undefined, () => setWorld(choose(world, choice.id, option.id)), {
          role: 'radio',
          'aria-checked': String(on),
          class: on ? 'selected' : '',
          title: isKind ? (WORLD_KINDS.find(k => k.id === option.id)?.description ?? option.label) : option.label,
        })
        group.append(b)
      }
      card.append(el('div', { class: 'wz-choice' }, el('span', { class: 'wz-label', text: choice.label }), group))
    }
    const k = index()
    const next = steps[k + 1]
    const nav = el('div', { class: 'wz-nav' })
    if (k > 0) nav.append(button('Back', 'prev', () => go(steps[k - 1].id), { class: 'wz-back' }))
    if (next)
      nav.append(
        button(
          step.id === 'seed'
            ? `Start with ${next.short.toLowerCase()}`
            : next.id === 'reveal'
              ? 'Roll up the planet'
              : `Next: ${next.short}`,
          'next',
          () => go(next.id),
          {
            class: 'primary wz-next',
          },
        ),
      )
    card.append(nav)
    canvas.setAttribute(
      'aria-label',
      `${step.title}: ${layerNumbers(layers[Math.min(k, layers.length - 1)] ?? 'seed', shown, world).join(', ')}`,
    )
  }

  /* ------------------------------------------------------------- layout --- */
  type Box = { x: number; y: number; w: number; h: number }
  function geometry() {
    const W = stage.clientWidth,
      H = stage.clientHeight
    const phone = W < 760
    const c = card.hidden ? undefined : card.getBoundingClientRect(),
      s = stage.getBoundingClientRect()
    let free: Box
    if (phone) free = { x: 0, y: 0, w: W, h: c ? Math.max(200, c.top - s.top) : H }
    else free = c ? { x: c.right - s.left + 12, y: 0, w: W - (c.right - s.left) - 12, h: H } : { x: 0, y: 0, w: W, h: H }
    return { W, H, phone, free, stageRect: s }
  }
  function plateGeometry(g: ReturnType<typeof geometry>) {
    const { free, phone } = g
    if (phone) {
      const r = Math.min(free.w * 0.4, (free.h - 84) * 0.42)
      return { cx: free.x + free.w / 2, cy: free.y + 58 + (free.h - 58) / 2, r, legendX: 0, legendW: 0, phone }
    }
    const legendW = Math.min(330, free.w * 0.3)
    const legendX = free.x + free.w - legendW - 24
    const globeW = legendX - free.x - 40
    const r = Math.min(globeW * 0.4, free.h * 0.33)
    return { cx: free.x + globeW / 2 + 10, cy: free.y + free.h * 0.47, r, legendX, legendW, phone }
  }
  /** On the orbit step the globe shrinks until the outermost moon fits. */
  function plateRadius(base: { cx: number; r: number; legendX: number; phone: boolean }, g: ReturnType<typeof geometry>) {
    if (address?.step !== 'orbit' || !shown) return base.r
    const b = shown.blueprint
    const outer = Math.max(1.15, ...b.moons.map(m => m.orbit + m.radius * 2), ...b.rings.map(r => r.outer))
    const half = base.phone ? g.free.w / 2 - 14 : Math.min(base.cx - g.free.x, base.legendX - base.cx) - 24
    return Math.min(base.r, half / outer)
  }
  function pose(): Pose {
    if (shown) return shown.blueprint
    const r = resolveWorld(address!.world)
    return { axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase }, sun: r.sunDirection }
  }

  /* ------------------------------------------------------------ drawing --- */
  function invalidate() {
    if (!raf && isOpen) raf = requestAnimationFrame(frame)
  }
  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1)
    const w = Math.max(1, Math.round(stage.clientWidth * dpr)),
      h = Math.max(1, Math.round(stage.clientHeight * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = context.width = w
      canvas.height = context.height = h
      contextKey = ''
    }
    return dpr
  }
  function frame(now: number) {
    raf = 0
    if (!isOpen || !address) return
    const dpr = resize()
    const g = geometry()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, g.W, g.H)
    let animating = false
    const m = mode()
    // A new view (plate or sheets) fades up from a third, never from nothing.
    const fade = still() ? 1 : 0.35 + 0.65 * ease(clamp01((now - viewStarted) / 380))
    if (m === 'plate') animating = drawPlate(now, g, dpr, fade)
    else if (m === 'sheets') animating = drawSheets(now, g, fade)
    else {
      const started = performance.now()
      animating = drawReveal(now, g)
      if (reveal && animating) metrics.curlDraw.push(performance.now() - started)
    }
    if (fade < 1) animating = true
    if (metrics.firstGraticule === undefined) metrics.firstGraticule = performance.now() - metrics.opened
    if (animating) invalidate()
  }

  function drawPlate(now: number, g: ReturnType<typeof geometry>, dpr: number, fade: number) {
    const base = plateGeometry(g)
    const target = plateRadius(base, g)
    if (!radius || still()) radius = target
    radius += (target - radius) * 0.18
    if (Math.abs(target - radius) < 0.3) radius = target
    const map = new GlobeMap(base.cx, base.cy, radius).turn(pose())
    const active = Math.max(0, layers.indexOf(address!.step as LayerId))
    const activeId = layers[active]
    const drawIn = still() ? 1 : ease(clamp01((now - stepStarted) / DRAW_IN_MS))
    const refresh = still() ? 1 : ease(clamp01((now - dataStarted) / 500))
    const focusProgress = Math.min(drawIn, Math.max(refresh, drawIn < 1 ? 0 : 1))
    const t = still() ? 0 : now / 1000
    const options = {
      layers,
      active,
      progress: (k: number) => (k === active ? focusProgress : 1),
      t,
      alpha: fade,
      section: !g.phone || g.H > 560,
    }
    const key = [shownKey, address!.step, g.W, g.H, radius.toFixed(2), dpr, fade.toFixed(3)].join()
    if (key !== contextKey) {
      contextKey = key
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      cctx.clearRect(0, 0, g.W, g.H)
      drawGlobe(cctx, shown, map, { ...options, part: 'context' })
      drawAxis(cctx, map, fade, base.phone ? g.W - 12 : base.legendX - 24)
      drawPlateText(cctx, map, base, g, active, fade)
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(context, 0, 0)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawGlobe(ctx, shown, map, { ...options, part: 'focus' })
    const moving = activeId === 'weather' || activeId === 'flow'
    return drawIn < 1 || refresh < 1 || radius !== target || (moving && !still())
  }

  /** Legend, numbered callouts and the title block. */
  function drawPlateText(
    c: CanvasRenderingContext2D,
    map: GlobeMap,
    base: ReturnType<typeof plateGeometry>,
    g: ReturnType<typeof geometry>,
    active: number,
    alpha: number,
  ) {
    const world = address!.world
    if (base.phone) {
      // One callout: the active layer, labelled across the top.
      const id = layers[active]
      const numbers = layerNumbers(id, shown, world)
      const y = g.free.y + 18
      badge(c, 22, y, active + 1, ACC, alpha)
      label(c, LONG_TITLES[id].toUpperCase(), 36, y, ACC, alpha, 'left', '600 11px ui-monospace, "SF Mono", Menlo, monospace')
      label(c, numbers.join(' · '), 36, y + 17, INK, alpha * 0.72, 'left', '10px ui-monospace, "SF Mono", Menlo, monospace')
      const [leader] = placeLeaders([{ index: active, id, y: y + 30, x: Math.min(g.W - 30, base.cx) }], shown, map, 0)
      if (leader) drawLeader(c, leader, ACC, alpha)
      return
    }
    const rowH = Math.min(62, (g.free.h - 200) / layers.length)
    const top = g.free.y + Math.max(40, (g.free.h - rowH * layers.length) / 2 - 30)
    const rows = layers.map((id, k) => ({ index: k, id, y: top + k * rowH + 8 }))
    label(c, 'LAYERS', base.legendX, top - 22, INK, alpha * 0.5, 'left', '600 10px ui-monospace, "SF Mono", Menlo, monospace')
    c.strokeStyle = rgba(INK, alpha * 0.18)
    c.lineWidth = 1
    c.beginPath()
    c.moveTo(base.legendX, top - 10)
    c.lineTo(base.legendX + base.legendW, top - 10)
    c.stroke()
    const leaders = placeLeaders(rows.filter(r => r.index <= active).reverse(), shown, map, base.legendX)
    for (const leader of leaders) drawLeader(c, leader, leader.index === active ? ACC : INK, alpha * (leader.index === active ? 1 : 0.55))
    for (const row of rows) {
      const k = row.index,
        reached = k <= active,
        on = k === active
      const colour = on ? ACC : INK
      const a = alpha * (on ? 1 : reached ? 0.78 : 0.28)
      badge(c, base.legendX + 9, row.y, k + 1, colour, a)
      label(c, LONG_TITLES[row.id], base.legendX + 26, row.y, colour, a, 'left', `${on ? 600 : 500} 13px system-ui, sans-serif`)
      if (!reached) continue
      layerNumbers(row.id, shown, world).forEach((line, j) =>
        label(c, line, base.legendX + 26, row.y + 17 + j * 14, INK, a * 0.75, 'left', '10.5px ui-monospace, "SF Mono", Menlo, monospace'),
      )
    }
    // Title block.
    const bw = Math.min(base.legendW, 300),
      bh = 58,
      bx = base.legendX,
      by = g.free.y + g.free.h - bh - 22
    c.strokeStyle = rgba(INK, alpha * 0.35)
    c.lineWidth = 1
    c.strokeRect(bx + 0.5, by + 0.5, bw, bh)
    c.beginPath()
    c.moveTo(bx, by + 22.5)
    c.lineTo(bx + bw, by + 22.5)
    c.moveTo(bx + bw * 0.62, by)
    c.lineTo(bx + bw * 0.62, by + 22)
    c.stroke()
    const mono = '10px ui-monospace, "SF Mono", Menlo, monospace'
    label(c, 'PLANETORY', bx + 8, by + 11.5, INK, alpha * 0.8, 'left', `600 ${mono}`)
    label(
      c,
      `PLATE ${String(active + 1).padStart(2, '0')} / ${String(layers.length).padStart(2, '0')}`,
      bx + bw * 0.62 + 8,
      by + 11.5,
      INK,
      alpha * 0.7,
      'left',
      mono,
    )
    const kind = worldKind(world.kind)!
    label(c, `${LONG_TITLES[layers[active]].toUpperCase()}`, bx + 8, by + 34, ACC, alpha, 'left', `600 ${mono}`)
    label(c, `${kind.label.toLowerCase()} · seed ${world.seed} · orthographic, radius 1`, bx + 8, by + 48, INK, alpha * 0.6, 'left', mono)
  }
  function badge(c: CanvasRenderingContext2D, x: number, y: number, n: number, colour: string, a: number) {
    c.beginPath()
    c.arc(x, y, 8, 0, Math.PI * 2)
    c.fillStyle = rgba(BG, 1)
    c.fill()
    c.strokeStyle = rgba(colour, a)
    c.lineWidth = 1
    c.stroke()
    label(c, String(n), x, y + 0.5, colour, a, 'center', '600 9.5px ui-monospace, "SF Mono", Menlo, monospace')
  }
  function drawLeader(c: CanvasRenderingContext2D, l: { ax: number; ay: number; ex: number; ey: number }, colour: string, a: number) {
    c.lineCap = 'round'
    c.strokeStyle = rgba(BG, 0.85 * a)
    c.lineWidth = 3
    c.beginPath()
    c.moveTo(l.ax, l.ay)
    c.lineTo(l.ex, l.ey)
    c.stroke()
    c.strokeStyle = rgba(colour, a * 0.85)
    c.lineWidth = 0.8
    c.stroke()
    c.beginPath()
    c.arc(l.ax, l.ay, 2.6, 0, Math.PI * 2)
    c.fillStyle = rgba(colour, a)
    c.fill()
    c.strokeStyle = rgba(BG, a)
    c.lineWidth = 1
    c.stroke()
  }

  /* ------------------------------------------------------------- sheets --- */
  function sheetLayout(g: ReturnType<typeof geometry>) {
    const n = layers.length
    const labelW = g.phone ? 92 : 230
    const right = g.phone ? 12 : 56
    // A sheet is 2π by π radii; tilted back it shows cos(TILT) of its height, a little taller at the near edge.
    const depth = Math.PI * Math.cos(TILT) * 1.12
    const pitch = depth * (g.phone ? 1.12 : 1.3)
    const top = g.phone ? 14 : 34,
      bottom = g.phone ? 10 : 30
    const unit = Math.min((g.free.w - labelW - right) / (Math.PI * 2 * 1.08), (g.free.h - top - bottom) / (pitch * (n - 1) + depth))
    const cx = g.free.x + labelW + (g.free.w - labelW - right) / 2
    // The middle of the stack sits in the middle of the free space.
    const cy = g.free.y + top + (g.free.h - top - bottom) / 2
    return { n, unit, pitch, cx, cy, labelW }
  }
  function sheetMap(L: ReturnType<typeof sheetLayout>, k: number) {
    const m = new SheetMap()
    const turn = poseTurn(pose())
    m.s = rotX(-TILT)
    m.e = m.s
    m.lon0 = turn.lon0
    m.unit = L.unit
    m.cx = L.cx
    m.cy = L.cy
    m.perspective = SHEET_PERSPECTIVE
    m.sun = sunOnPlanet()
    // Sheet 0 at the bottom; the sheet plane sits at z = 1 before it rolls.
    m.C = [-m.s[2], -m.s[5], -m.s[8]]
    m.lift = (k - (L.n - 1) / 2) * L.pitch
    return m
  }
  function sunOnPlanet(): [number, number, number] {
    const map = new GlobeMap(0, 0, 1).turn(pose())
    return map.sun
  }
  function sheetLabel(c: CanvasRenderingContext2D, m: SheetMap, k: number, id: LayerId, g: ReturnType<typeof geometry>, a: number) {
    const [x, y] = sheetLabelPoint(m)
    const numbers = layerNumbers(id, shown, address!.world)
    const mono = g.phone ? '9.5px ui-monospace, "SF Mono", Menlo, monospace' : '11px ui-monospace, "SF Mono", Menlo, monospace'
    const n = String(k + 1).padStart(2, '0')
    if (g.phone) {
      // Phones: number and one word, left of the sheet's near corner.
      label(c, `${n} ${SHORT_TITLES[id].toUpperCase()}`, 10, y - 4, INK, a * 0.9, 'left', `600 ${mono}`)
      return
    }
    c.strokeStyle = rgba(INK, a * 0.35)
    c.lineWidth = 0.8
    c.beginPath()
    c.moveTo(x - 6, y)
    c.lineTo(x - 18, y)
    c.stroke()
    label(c, `${n}  ${LONG_TITLES[id].toUpperCase()}`, x - 24, y - 7, INK, a * 0.95, 'right', `600 ${mono}`)
    label(c, numbers[0] ?? '', x - 24, y + 8, INK, a * 0.55, 'right', '10px ui-monospace, "SF Mono", Menlo, monospace')
  }
  function drawSheets(now: number, g: ReturnType<typeof geometry>, fade: number) {
    const L = sheetLayout(g)
    const t = still() ? 0 : now / 1000
    let animating = false
    layers.forEach((id, k) => {
      const rise = still() ? 1 : ease(clamp01((now - viewStarted - k * 55) / 420))
      const delay = 0.35 + 0.65 * rise
      if (rise < 1) animating = true
      const m = sheetMap(L, k)
      m.lift -= (1 - rise) * 0.6
      const a = fade * delay
      sheetFrame(ctx, m, INK, a, 0.92 * a)
      drawSheetLayer(ctx, id, shown, m, { c: INK, a: a * 0.95, prog: 1, t, focus: true, age: 0, sheet: true })
      sheetLabel(ctx, m, k, id, g, a)
    })
    if (layers.some(id => id === 'weather' || id === 'flow') && !still()) animating = true
    return animating
  }

  /* ------------------------------------------------------------- reveal --- */
  function startReveal() {
    reveal = { start: performance.now() }
    metrics.curl = []
    metrics.curlDraw = []
  }
  let lastRevealFrame = 0
  function drawReveal(now: number, g: ReturnType<typeof geometry>) {
    if (!reveal || !address) return false
    const dataReady = shownKey === worldKey(address.world)
    if (!dataReady) {
      // The data is still coming: hold the stack (or the graticule) with the spinner.
      reveal.start = now
      busy.hidden = false
      drawSheets(now, g, 1)
      return true
    }
    if (lastRevealFrame && now - reveal.start < REVEAL_MS) metrics.curl.push(now - lastRevealFrame)
    lastRevealFrame = now
    const L = sheetLayout(g)
    const turn = poseTurn(pose())
    const disc = editor.disc()
    const target = { x: disc.x - g.stageRect.left, y: disc.y - g.stageRect.top, r: disc.r }
    const T = still() ? 1 : clamp01((now - reveal.start) / REVEAL_MS)
    // Merge the stack, turn it to the planet's axis, roll it into a tube, pinch the tube into a sphere.
    // The size grows with the pinch, so the tube (π radii tall) never outgrows the final globe.
    const merge = ease(clamp01(T / 0.24)),
      turnT = ease(clamp01((T - 0.1) / 0.5)),
      move = ease(clamp01((T - 0.12) / 0.55)),
      roll = ease(clamp01((T - 0.24) / 0.36)),
      pinch = ease(clamp01((T - 0.42) / 0.4)),
      grow = clamp01((T - 0.3) / 0.54),
      settle = ease(clamp01((T - 0.8) / 0.2))
    const tilted = rotX(-TILT)
    const s = blendTurn(tilted, turn.s, turnT)
    const sun = sunOnPlanet()
    const paint = (m: SheetMap) => {
      m.s = s
      m.e = s
      m.lon0 = turn.lon0
      m.roll = roll
      m.pinch = pinch
      m.perspective = SHEET_PERSPECTIVE * (1 - turnT)
      // Width 2π·unit flat, 2·unit rolled; height π·unit until it pinches to 2·unit.
      const tall = Math.PI / 2 + (1 - Math.PI / 2) * pinch
      const fit = Math.min(target.r, (target.r * 1.15) / tall)
      m.unit = L.unit + (fit - L.unit) * ease(grow)
      m.cx = L.cx + (target.x - L.cx) * move
      m.cy = L.cy + (target.y - L.cy) * move
      m.sun = sun
    }
    // Disc fill appears as the sphere closes.
    if (pinch > 0.6) {
      ctx.beginPath()
      ctx.arc(target.x, target.y, target.r, 0, Math.PI * 2)
      ctx.fillStyle = rgba('24,24,26', clamp01((pinch - 0.6) / 0.4))
      ctx.fill()
    }
    layers.forEach((id, k) => {
      const flat = id === 'air' || id === 'orbit'
      const a = flat ? 1 - merge : 1 - merge * 0.35
      if (a <= 0.01) return
      const m = new SheetMap()
      paint(m)
      m.lift = (k - (L.n - 1) / 2) * L.pitch * (1 - merge)
      const ez: [number, number, number] = [s[2], s[5], s[8]]
      m.C = [-ez[0] * (1 - roll), -ez[1] * (1 - roll), -ez[2] * (1 - roll)]
      if (roll < 0.35) sheetFrame(ctx, m, INK, a * (1 - roll / 0.35), (k === 0 ? 0.92 : 0.5 * (1 - merge)) * (1 - roll / 0.35))
      drawSheetLayer(ctx, id, shown, m, { c: INK, a: a * 0.95, prog: 1, t: 0, focus: true, age: 0, sheet: true })
      if (merge < 1) sheetLabel(ctx, m, k, id, g, 1 - merge)
    })
    if (settle > 0) {
      const m = new GlobeMap(target.x, target.y, target.r).turn(pose())
      ctx.beginPath()
      ctx.arc(target.x, target.y, target.r, 0, Math.PI * 2)
      ctx.strokeStyle = rgba(INK, settle * 0.85)
      ctx.lineWidth = 1.3
      ctx.stroke()
      if (shown) {
        drawLayer(ctx, 'air', shown, m, { c: INK, a: settle * 0.8, prog: 1, t: 0, focus: false, age: 3 })
        drawLayer(ctx, 'orbit', shown, m, { c: INK, a: settle * 0.9, prog: settle, t: 0, focus: false, age: 3 })
      }
    }
    if (T < 1) return true
    // Hold on the globe until the editor shows the planet, then cross-fade to it.
    const ready = editor.ready(address.world)
    busy.hidden = ready
    if (ready && !reveal.left) {
      reveal.left = true
      root.classList.add('leaving')
      setTimeout(() => leave(), still() ? 0 : FADE_MS)
    }
    return !ready
  }

  /* ------------------------------------------------------------- public --- */
  window.addEventListener('resize', () => {
    contextKey = ''
    invalidate()
  })
  reduced.addEventListener('change', invalidate)
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (!isOpen || !address || event.target instanceof HTMLInputElement || event.altKey || event.metaKey || event.ctrlKey) return
    const k = index()
    if (event.key === 'ArrowRight' && steps[k + 1]) go(steps[k + 1].id)
    else if (event.key === 'ArrowLeft' && k > 0) go(steps[k - 1].id)
  })

  return {
    get open() {
      return isOpen
    },
    /** Show the wizard at an address; push makes a new history entry. */
    show(next: WizardAddress, push = false) {
      const previous = isOpen ? mode() : undefined
      if (!isOpen) {
        metrics.opened = performance.now()
        metrics.firstGraticule = undefined
        metrics.firstData = undefined
      }
      isOpen = true
      root.hidden = false
      root.classList.remove('leaving')
      document.body.dataset.wizard = 'open'
      const kindChanged = !address || address.world.kind !== next.world.kind
      address = next
      if (kindChanged || !steps.length) {
        steps = stepsFor(next.world)
        layers = layersFor(next.world).map(s => s.id as LayerId)
      }
      if (push) history.pushState(null, '', url(next))
      if (!shown || shownKey !== worldKey(next.world)) {
        const hit = cache.get(worldKey(next.world))
        // A drawing of the other body (solid or gas) would mislead: start from the bare graticule.
        if (!hit && shown && kindBody(shown.blueprint.world.kind) !== kindBody(next.world.kind)) {
          shown = undefined
          shownKey = ''
        }
        request(next.world)
      }
      enter(previous)
      if (reveal && previous === 'reveal') reveal = { start: performance.now() }
    },
    hide() {
      isOpen = false
      reveal = undefined
      root.hidden = true
      root.classList.remove('leaving')
      delete document.body.dataset.wizard
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    },
  }
}
export type Wizard = ReturnType<typeof createWizard>
