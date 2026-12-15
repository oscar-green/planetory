import './wizard.css'
import { createBlueprint, resolveWorld, WORLD_KINDS, worldKind, type Blueprint, type WorldDescription } from 'planetory'
import { icon, type IconName } from '../icons.js'
import {
  ACC,
  BG,
  axisViewPose,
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
  label as labelAt,
  placeLeaders,
  leaderTo,
  type Leader,
  poseTurn,
  prep,
  prepare,
  rgba,
  rotX,
  sheetFrame,
  sheetLabelPoint,
  SheetMap,
  swapLines,
  type Lines,
  type Pose,
  type Prepared,
} from './draw.js'
import { stormLines } from './art.js'
import { cloudLevel as levelAt, cloudQuantiles, type Fields } from './fields.js'
import {
  blendCompanions,
  blendPose,
  copyFields,
  MOON_KEYS,
  Morpher,
  print,
  RING_KEYS,
  warmHatching,
  warmMorph,
  type MorphMoon,
  type MorphRing,
  type Needs,
} from './morph.js'
import { reuseSketch, sketchSteps, sketchStorms, surfaceKey, type Sketch } from './sketch.js'
import {
  countOf,
  countRange,
  layersFor,
  optionsOf,
  selected,
  choose,
  stepsFor,
  withCount,
  wizardQuery,
  type CountKey,
  type LayerId,
  type Step,
  type StepId,
  type WizardAddress,
} from './steps.js'
import { techFor, techParts, type Tech } from './tech.js'

/*
 * The wizard: one front door that explains how a planet is made, one layer at
 * a time, with illustrations of the world being made (illustrate.ts: cheap
 * seeded drawings of the choices, not the generated planet). Each layer step is an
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
/** Globe to sheets (or back) from end to end. */
const FOLD_MS = 1400
/** The globe's turn on the layer steps: once around in two minutes (radians a second). */
const SPIN_RATE = (Math.PI * 2) / 120
/** The turn takes this long to start (after a fold); a leader this long to draw in or back. */
const SPIN_EASE_MS = 300
const LEADER_MS = 260
/** Frames a second while the turn is all that moves. */
const SPIN_FPS = 30
/** A fold toward the sheets has undone the globe's turn by here (the tube is still rolled). */
const SPIN_UNWIND = 0.45

const LONG_TITLES: Record<LayerId, string> = {
  seed: 'Planet type',
  plates: 'Tectonic plates',
  terrain: 'Terrain',
  climate: 'Climate and biomes',
  water: 'Oceans and rivers',
  light: 'Axis',
  air: 'Atmosphere',
  weather: 'Wind and weather',
  orbit: 'Moons and rings',
  bands: 'Cloud bands',
  flow: 'Flow',
  storms: 'Storms',
}

const SHORT_TITLES: Record<LayerId, string> = {
  seed: 'Planet type',
  plates: 'Plates',
  terrain: 'Terrain',
  climate: 'Climate',
  water: 'Water',
  light: 'Axis',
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
/** Two "r,g,b" colours mixed. */
function mixColour(a: string, b: string, t: number) {
  if (t <= 0 || a === b) return a
  if (t >= 1) return b
  const x = a.split(',').map(Number),
    y = b.split(',').map(Number)
  return x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')
}
const pct = (x: number) => `${Math.round(x * 100)}%`
const deg = (x: number) => `${Math.round((x * 180) / Math.PI)}°`
const worldKey = (world: WorldDescription) => JSON.stringify(world)
const EMPTY_LINES: Lines = prep({
  points: new Float32Array(0),
  values: new Float32Array(0),
  starts: Uint32Array.of(0),
  tags: new Float32Array(0),
})

/** The numbers a layer's legend row shows: this world's settings and the values its description decides. */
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
    case 'light':
      return [`axis tilt ${deg(b.axis.tilt)}`, `one day ${Math.round((Math.PI * 2) / b.axis.spinRate)} s`]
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
  // The drawings are illustrations: only settings and what the description itself decides are numbers here.
  const d = resolved.defaults
  if (b.body === 'solid') {
    switch (id) {
      case 'plates': {
        const count = world.plates ?? d.plates
        const label = `${count} plates`
        return world.plates === undefined ? [label, "the seed's count"] : [label]
      }
      case 'terrain':
        return [`sea level ${(world.seaLevel ?? d.seaLevel).toFixed(2)}`]
      case 'climate':
        return [`temperature ${(world.warmth ?? d.warmth).toFixed(2)}`, `moisture ${(world.moisture ?? d.moisture).toFixed(2)}`]
      case 'water':
        return [`basins hold ${world.liquid ?? resolved.style.look.liquid}`, `glacier ice ${(world.ice ?? d.ice).toFixed(2)}`]
      case 'weather':
        return [`cloud cover ${pct(b.weather.cloudCover)}`, `storminess ${b.weather.storminess.toFixed(2)}`]
    }
  } else if (b.body === 'gas') {
    switch (id) {
      case 'bands':
        return [`${b.bands} bands`, `contrast ${b.contrast.toFixed(2)}`]
      case 'flow':
        return [`turbulence ${b.turbulence.toFixed(2)}`]
      case 'storms': {
        const largest = Math.max(0, ...b.storms.map(s => (s.size?.east ?? s.radius) * 2))
        return [
          `${b.storms.length} storm${b.storms.length === 1 ? '' : 's'}`,
          b.storms.length ? `largest ${deg(largest)} across` : 'no storms',
        ]
      }
    }
  }
  return []
}

export function createWizard(root: HTMLElement, editor: EditorBridge) {
  const layerTitle = (id: LayerId, short = false) => {
    if (address?.world.kind === 'star') return id === 'seed' ? 'Body type' : short ? 'Starlight' : 'Starlight and rotation'
    return (short ? SHORT_TITLES : LONG_TITLES)[id]
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const still = () => reduced.matches

  /* ---------------------------------------------------------------- DOM --- */
  const layersButton = button('All layers', 'parameters', () => go('layers'), {
    class: 'wz-layers',
    'aria-label': 'All layers',
    title: 'Every layer as a stack of map sheets',
  })
  const skipButton = button('Skip to lab', 'next', () => leave('skip'), {
    class: 'wz-skip',
    'aria-label': 'Skip to lab',
    title: 'Open this world in the lab now',
  })
  const head = el(
    'header',
    { class: 'wz-head' },
    el(
      'h1',
      {},
      el('a', { href: '/', title: 'Planetory home' }, el('img', { src: '/tidal-atlas.svg', width: 26, height: 26, alt: '' }), 'Planetory'),
    ),
    el('div', { class: 'wz-actions' }, layersButton, skipButton),
  )
  const canvas = el('canvas', { class: 'wz-canvas', role: 'img' })
  const card = el('section', { class: 'wz-card', 'aria-live': 'polite' })
  /** "How it works": the step's techniques, in a box of its own that folds away. Phones show it as a tab of the card. */
  const TECH_KEY = 'planetory.wizard.tech'
  let techOpen = true
  try {
    techOpen = localStorage.getItem(TECH_KEY) !== 'closed'
  } catch {
    // No storage: the box starts open.
  }
  /** On a phone, the card shows the techniques in place of the step's text and choices. */
  let techTab = false
  const phoneLayout = matchMedia(
    '(max-width: 940px), (pointer: coarse) and (max-width: 1000px) and (max-height: 540px) and (orientation: landscape)',
  )
  const landscape = matchMedia('(orientation: landscape)')
  const styleDialog = el('dialog', { class: 'wz-style-dialog', 'aria-label': 'Planet style' })
  const techContent = el('div', { class: 'wz-tech-content', id: 'wz-tech-content' })
  const techToggle = button('How it works', 'chevron', () => setTechOpen(!techOpen), {
    class: 'wz-tech-toggle',
    'aria-controls': techContent.id,
  })
  const techBox = el('section', { class: 'wz-tech', 'aria-label': 'How it works' }, techToggle, techContent)
  function setTechOpen(open: boolean) {
    techOpen = open
    techBox.classList.toggle('closed', !open)
    techContent.hidden = !open
    techToggle.setAttribute('aria-expanded', String(open))
    techToggle.title = open ? 'Minimise the technical notes' : 'Show how this step works'
    try {
      localStorage.setItem(TECH_KEY, open ? 'open' : 'closed')
    } catch {
      // Not remembered.
    }
  }
  setTechOpen(techOpen)
  /** A note's text, its links opening in a new tab. */
  const techText = (text: string) =>
    techParts(text).map(part =>
      typeof part === 'string' ? part : el('a', { href: part[1], target: '_blank', rel: 'noopener noreferrer', text: part[0] }),
    )
  function techBody(tech: Tech) {
    const list = el('dl', { class: 'wz-tech-list' })
    for (const [name, text] of tech.techniques) list.append(el('dt', { text: name }), el('dd', {}, ...techText(text)))
    const intro = tech.intro ? el('p', { class: 'wz-text' }, ...techText(tech.intro)) : undefined
    return el('div', { class: 'wz-tech-body' }, intro, list)
  }
  /** Buttons over the drawing: each sheet of All layers, and each legend row of a plate, opens its step. */
  const hits = el('nav', { class: 'wz-hits', 'aria-label': 'Layers in the drawing' })
  const controls = el('div', { class: 'wz-controls' }, card, techBox)
  const stage = el('div', { class: 'wz-stage' }, canvas, hits, controls)
  root.classList.add('wizard')
  root.replaceChildren(head, stage, styleDialog)
  const controlRadius = parseFloat(getComputedStyle(skipButton).borderTopLeftRadius)
  const ctx = canvas.getContext('2d')!
  warmHatching()
  const context = document.createElement('canvas')
  const cctx = context.getContext('2d')!

  /* -------------------------------------------------------------- state --- */
  let address: WizardAddress | undefined
  let steps: Step[] = [],
    layers: LayerId[] = []
  /** The settled drawing of the address's world; a morph draws over it while a choice changes the world. */
  let shown: Prepared | undefined,
    shownKey = ''
  let morph: Morph | undefined
  let stepStarted = 0,
    dataStarted = 0,
    viewStarted = 0,
    contextKey = '',
    raf = 0,
    isOpen = false
  let reveal: { start: number; ready?: number; left?: boolean } | undefined
  let editorError: string | undefined
  /** Smoothed globe radius on the plate (it shrinks to fit orbits). */
  let radius = 0
  /** The layer button under the pointer or keyboard focus, highlighted on the canvas. */
  let hot: LayerId | undefined
  /**
   * The globe's slow turn on the layer steps: `spin` is the angle it has turned (added to the
   * spin phase, kept within half a turn either way), `spinSpeed` its share of SPIN_RATE and
   * `leaderReach` how far the legend's leaders are drawn. See turnGlobe. Each legend row keeps
   * the anchor its leader took (`picks`: since when, and how far it is drawn), a leader its row
   * gave up draws back (`retired`), and `leadersUntil` is when the last of them has finished.
   */
  let spin = 0,
    spinSpeed = 0,
    leaderReach = 0,
    spinAt = 0,
    leadersUntil = 0
  type LegendRow = { index: number; id: LayerId; y: number }
  let picks = new Map<number, { pick: number; at: number; own: number }>()
  let retired: { row: LegendRow; pick: number; at: number; from: number }[] = []
  /** This frame's time, and the last painted frame's; `urgent` when something other than the turn asked for a frame. */
  let frameNow = 0,
    painted = 0,
    urgent = false
  let clicked: LayerId | undefined
  /**
   * The fold between a layer step's globe and the stack of sheets: `u` runs from
   * 0 (the globe as the step draws it) to 1 (the sheets as All layers draws them),
   * from \`from\` toward \`to\` since \`at\`. \`step\` is the layer step on the globe's
   * side; \`hot\` the sheet highlighted when a gather started.
   */
  let fold:
    | {
        from: number
        to: 0 | 1
        at: number
        step: LayerId
        hot?: LayerId
        started: number
        frames: number[]
        draws: number[]
        last?: number
        begun: number
      }
    | undefined
  /** Measurement switches: a still clock, and one layer alone on the plate. */
  let frozen: number | undefined
  let onlyLayer: LayerId | undefined
  let heldView: Pose | undefined
  const cache = new Map<string, Prepared>()
  const morpher = new Morpher()
  /** Bodies whose morph code has run once (see warmMorph). */
  const warmed = new Set<string>()
  type Change = {
    change: string
    /** How the target's sketch came: already sketched, rebuilt from a sketch on hand at the click, or sketched in slices. */
    source: 'cached' | 'reused' | 'sketched'
    /** Main-thread work for the target's sketch (ms): the rebuild at the click, or the slices summed. */
    sketchMs: number
    firstFrameMs?: number
    /** Click to the target's sketch being there (0 when it was). */
    dataMs?: number
    finalMs?: number
    frameMs: number[]
    drawMs: number[]
  }
  const metrics: {
    firstGraticule?: number
    firstData?: number
    curl: number[]
    curlDraw: number[]
    /** Main-thread work per sketch built in slices (ms), and per sketch left unfinished for a newer choice. */
    sketch: number[]
    /** Each finished fold: toward the sheets (1) or a globe (0), its length, frame intervals and drawing time per frame. */
    folds: { to: number; ms: number; frameMs: number[]; drawMs: number[] }[]
    dropped: number[]
    changes: Change[]
    opened: number
  } = {
    curl: [],
    curlDraw: [],
    sketch: [],
    folds: [],
    dropped: [],
    changes: [],
    opened: 0,
  }
  ;(window as unknown as { planetoryWizard: unknown }).planetoryWizard = {
    metrics,
    state: () => ({
      step: address?.step,
      shown: !morph && shownKey === worldKey(address?.world ?? ({} as WorldDescription)),
      morphing: Boolean(morph),
      revealing: Boolean(reveal),
      cached: [...cache.keys()],
      building: Boolean(build),
      folding: Boolean(fold),
      /** The globe's turn: its angle, whether it is turning, and how far the leaders are drawn. */
      spin,
      turning: spinSpeed > 0,
      leaders: leaderReach,
    }),
    /** Measurement switch: forget every sketched world but the one on screen. */
    forget() {
      for (const key of [...cache.keys()]) if (key !== shownKey) cache.delete(key)
    },
    /** Hold the animation clock (dashes, drift and the globe's turn stand still), or let it run again. */
    freeze(on: boolean) {
      frozen = on ? performance.now() / 1000 : undefined
      invalidate()
    },
    /** Hold the plate's view where it is (a change that turns the globe then only changes its lines), or let it turn again. */
    holdView(on: boolean) {
      heldView = on ? pose() : undefined
      invalidate()
    },
    /** Draw only this layer on the plate (no globe, legend or other layers), or everything again. */
    only(id?: LayerId) {
      onlyLayer = id
      contextKey = ''
      invalidate()
    },
  }
  const clock = (now: number) => (still() ? 0 : (frozen ?? now / 1000))

  /* ------------------------------------------------------------ building --- */
  // One world is sketched at a time, on the page, in slices inside the animation
  // frame (sketch.ts), so no frame waits on it. Nothing is prepared ahead.
  const SLICE_MS = 8
  let build: { key: string; steps: Generator<void, Sketch>; work: number } | undefined
  function remember(key: string, prepared: Prepared) {
    cache.delete(key)
    cache.set(key, prepared)
    while (cache.size > 24) cache.delete(cache.keys().next().value!)
  }
  /** A prepared world, freshly used (the cache forgets the least recently used). */
  function recall(key: string) {
    const hit = cache.get(key)
    if (hit) remember(key, hit)
    return hit
  }
  /** Sketch this world next; a world asked for earlier and not finished is dropped. */
  function want(world: WorldDescription) {
    const key = worldKey(world)
    if (cache.has(key) || build?.key === key) return
    if (build) metrics.dropped.push(build.work)
    build = { key, steps: sketchSteps(world, morpher), work: 0 }
    invalidate()
  }
  /** Sketch until the deadline; a finished sketch is drawn from this frame on. */
  function work(deadline: number) {
    while (build && performance.now() < deadline) {
      const started = performance.now()
      const step = build.steps.next()
      build.work += performance.now() - started
      if (!step.done) continue
      const { key, work } = build
      build = undefined
      metrics.sketch.push(work)
      if (morph?.toKey === key) morph.metric.sketchMs = work
      const { blueprint, art, fields, traced } = step.value
      remember(key, prepare(blueprint, art, fields, traced))
      arrived(key)
    }
    if (build) invalidate()
  }

  /** Worlds that differ only in weather, air, sun, axis or companions are sketched from one another on the page. */
  const surfaces = new Map<string, string>()
  function surfaceOf(world: WorldDescription) {
    const key = worldKey(world)
    let surface = surfaces.get(key)
    if (surface === undefined) {
      const r = resolveWorld(world)
      surface = `${r.body.seed}|${surfaceKey(r)}`
      surfaces.set(key, surface)
      if (surfaces.size > 200) surfaces.delete(surfaces.keys().next().value!)
    }
    return surface
  }
  const sketchOf = (p: Prepared): Sketch => ({ blueprint: p.blueprint, art: p.art, fields: p.fields!, traced: p.traced ?? {} })
  function reusable(world: WorldDescription) {
    const surface = surfaceOf(world)
    for (const p of [shown, ...cache.values()]) if (p?.fields && surfaceOf(p.blueprint.world) === surface) return p
    return undefined
  }
  function instant(world: WorldDescription): Prepared | undefined {
    const key = worldKey(world)
    const hit = recall(key)
    if (hit) return hit
    const from = reusable(world)
    const sketch = from && reuseSketch(sketchOf(from), world)
    if (!sketch) return undefined
    const prepared = prepare(sketch.blueprint, sketch.art, sketch.fields, sketch.traced)
    remember(key, prepared)
    return prepared
  }

  /** New data for a world: a morph toward it picks it up on its next frame; a first drawing starts drawing in. */
  function arrived(key: string) {
    if (!address || key !== worldKey(address.world)) return
    if (morph) return invalidate()
    const full = cache.get(key)
    if (!full) return
    show(full, key)
  }
  function show(prepared: Prepared, key: string) {
    if (key === shownKey) return
    const first = !shown
    shown = prepared
    shownKey = key
    if (first) metrics.firstData ??= performance.now() - metrics.opened
    const body = prepared.fields?.body
    if (body && body !== 'star' && !warmed.has(body)) {
      warmed.add(body)
      warmMorph(morpher, prepared.fields!, () => Boolean(morph))
    }
    dataStarted = first ? performance.now() : 0
    contextKey = ''
    renderCard()
    invalidate()
  }

  /* -------------------------------------------------------------- morph --- */
  /*
   * A change of world morphs from whatever is on screen. Numbers (pose, sun,
   * air, moons, rings, cloud cover, storminess) move from the click. Fields
   * both worlds have blend from the moment the target's sketch is here, and
   * their lines are traced again each frame; lines no blend can carry swap,
   * line by line, on the same clock; anything whose data is the same stays
   * exactly as it is. The last frame is the target's drawing, bit for bit.
   */
  const BLEND_MS = 700,
    MIN_BLEND_MS = 380,
    POSE_MS = 640
  type Companions = { moons: MorphMoon[]; rings: MorphRing[]; air: { scaleHeight: number; density: number } }
  type Weather = { cover: number; storminess: number; seed: number }
  type Morph = {
    start: number
    to: WorldDescription
    toKey: string
    /** The drawing at the click (a settled world, or a frame of the morph this one interrupts) and its fields. */
    from: Prepared
    fields?: Fields
    pose: Pose
    toPose: Pose
    companions: Companions
    toCompanions: Companions
    weather?: Weather
    toWeather?: Weather
    /** The target's sketch once it is here, when it came, and the line swaps toward it. */
    target?: Prepared
    at?: number
    swaps?: { lines: Record<string, Lines | undefined>; hatches: Record<string, Lines | undefined>; same: Same }
    metric: Change
    lastFrame?: number
  }
  /** Which fields the two worlds share exactly: those lines stay as they are. */
  type Same = {
    coast: boolean
    relief: boolean
    climate: boolean
    plates: boolean
    bands: boolean
    clouds: boolean
    blend: boolean
    platesBlend: boolean
  }
  /** A morph frame: the drawing, its pose, how far companions have moved (0 to 1), and whether it is the last. */
  type Frame = { prepared: Prepared; pose: Pose; companions: number; finished: boolean }
  const companionsOf = (b: Blueprint): Companions => ({ moons: b.moons, rings: b.rings, air: b.air })
  function poseOf(world: WorldDescription): Pose {
    const r = resolveWorld(world)
    return { axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase }, sun: r.sunDirection }
  }
  function weatherOf(world: WorldDescription): Weather | undefined {
    const r = resolveWorld(world)
    const body = r.body as { clouds?: { seed: number; coverage: number } }
    return body.clouds ? { cover: body.clouds.coverage, storminess: r.style.look.storminess, seed: body.clouds.seed } : undefined
  }
  /** Moons, rings and air of any world at once: the blueprint's own placement code over a borrowed surface. */
  function commonOf(world: WorldDescription, any: Prepared): Companions {
    return companionsOf(createBlueprint(world, { reuse: { ...any.blueprint, world } as Blueprint }))
  }
  /** The reader chose another world: morph from whatever is on screen now. */
  function beginChange(world: WorldDescription) {
    const key = worldKey(world)
    const now = performance.now()
    const cached = cache.has(key)
    const ready = instant(world)
    const metric: Change = {
      change: describeChange(address?.world, world),
      source: cached ? 'cached' : ready ? 'reused' : 'sketched',
      sketchMs: performance.now() - now,
      frameMs: [],
      drawMs: [],
    }
    if (!ready) want(world)
    if (still() || (!shown && !morph)) {
      // Reduced motion, or nothing drawn yet: cut to the new drawing as soon as it exists.
      morph = undefined
      if (ready) show(ready, key)
      metric.firstFrameMs = 0
      metrics.changes.push(metric)
      return
    }
    // Start from the picture as it is, mid-morph or settled.
    const frame = morph ? morphFrame(now) : undefined
    const from = frame ? frame.prepared : shown!
    const fields = frame ? from.fields && copyFields(from.fields) : shown!.fields
    const fromWeather =
      from.blueprint.body === 'solid'
        ? {
            cover: from.blueprint.weather.cloudCover,
            storminess: from.blueprint.weather.storminess,
            seed: weatherOf(from.blueprint.world)?.seed ?? 0,
          }
        : undefined
    morph = {
      start: now,
      to: world,
      toKey: key,
      from: { ...from, fields },
      fields,
      pose: frame ? frame.pose : pose(),
      toPose: poseOf(world),
      companions: companionsOf(from.blueprint),
      toCompanions: commonOf(world, from),
      weather: fromWeather,
      toWeather: weatherOf(world),
      metric,
    }
    contextKey = ''
    // The first slice of the target's sketch runs in the click itself.
    work(performance.now() + SLICE_MS)
    invalidate()
  }
  function describeChange(from: WorldDescription | undefined, to: WorldDescription) {
    if (!from) return 'open'
    if (from.kind !== to.kind) return 'kind'
    if (from.seed !== to.seed) return 'seed'
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(
      k => JSON.stringify((from as Record<string, unknown>)[k]) !== JSON.stringify((to as Record<string, unknown>)[k]),
    )
    return keys.join('+') || 'same'
  }
  const lerp = (a: number, b: number, t: number) => (t <= 0 ? a : t >= 1 ? b : a + (b - a) * t)
  /** Morphs start fast and slow into place: a click shows on the very next frame. */
  const out = (x: number) => 1 - (1 - clamp01(x)) ** 3
  const same = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) =>
    a === b || (!!a && !!b && a.length === b.length && print(a) === print(b))
  /** Which layers the plate or sheets show now, so a frame traces only what is seen. */
  function visible(): Needs {
    const reached = (id: LayerId) => {
      const k = layers.indexOf(id)
      return k >= 0 && k <= Math.max(0, layers.indexOf(address!.step as LayerId))
    }
    const first = address!.step === 'seed'
    const sheets = mode() !== 'plate'
    return {
      coast: first || sheets || reached('terrain') || reached('water'),
      relief: first || sheets || reached('terrain'),
      climate: sheets || reached('climate'),
      bands: true,
      plates: sheets || reached('plates'),
      clouds: true,
    }
  }
  /** Line keys that may be traced from fields; everything else is drawn from line art. */
  const TRACED = ['coast', 'contours', 'bathymetry', 'isotherms', 'bandEdges', 'plates'] as const
  /** A swap toward `to`; a line that is itself mid-swap (an interrupted morph) gives way as a whole. */
  function swapOf(a: Lines | undefined, b: Lines | undefined): Lines | undefined {
    if (a && (a.swap || a.reach !== undefined)) return { ...(b ?? EMPTY_LINES), swap: a, reach: 0, grow: undefined }
    return swapLines(a, b)
  }
  function plan(M: Morph, T: Prepared) {
    const A = M.fields,
      B = T.fields
    const blend = Boolean(A && B && A.body === B.body)
    const sa = A?.body === 'solid' ? A : undefined,
      sb = B?.body === 'solid' ? B : undefined
    const fromWorld = M.from.blueprint.world
    const platesBlend = Boolean(sa && sb && fromWorld.seed === M.to.seed && fromWorld.kind === M.to.kind && fromWorld.style === M.to.style)
    const s: Same = {
      blend,
      platesBlend,
      coast: !!sa && !!sb && same(sa.coast, sb.coast),
      relief: !!sa && !!sb && same(sa.relief, sb.relief),
      climate: !!sa && !!sb && same(sa.temperature, sb.temperature) && same(sa.biomes, sb.biomes) && same(sa.seaIce, sb.seaIce),
      plates: !!sa && !!sb && sa.plates.count === sb.plates.count && same(sa.plates.masks, sb.plates.masks),
      bands: A?.body === 'gas' && B?.body === 'gas' && same(A.brightness, B.brightness),
      clouds: !!sa && !!sb && same(sa.clouds?.potential, sb.clouds?.potential),
    }
    // Lines a blend carries are traced each frame; the rest swap where they differ.
    const blended = new Set<string>()
    if (blend && sa) {
      blended.add('coast').add('contours').add('bathymetry').add('isotherms')
      if (platesBlend) blended.add('plates')
    }
    if (blend && !sa) blended.add('bandEdges')
    const lines: Record<string, Lines | undefined> = {}
    for (const k of new Set([...Object.keys(M.from.lines), ...Object.keys(T.lines)])) {
      if (blended.has(k)) continue
      if (k === 'storms' && M.weather && M.toWeather && M.weather.seed === M.toWeather.seed) continue
      lines[k] = swapOf(M.from.lines[k], T.lines[k])
    }
    const hatches: Record<string, Lines | undefined> = {}
    if (!(blend && sa))
      for (const k of new Set([...Object.keys(M.from.hatches), ...Object.keys(T.hatches)]))
        hatches[k] = swapOf(M.from.hatches[k], T.hatches[k])
    M.swaps = { lines, hatches, same: s }
  }
  function morphFrame(now: number): Frame {
    const M = morph!
    const T = (M.target ??= cache.get(M.toKey))
    if (T && M.at === undefined) {
      M.at = now
      M.metric.dataMs = now - M.start
      plan(M, T)
    }
    // Numbers move from the click.
    const pe = out((now - M.start) / POSE_MS),
      ce = out((now - M.start) / BLEND_MS)
    const pose = blendPose(M.pose, M.toPose, pe)
    const moons = blendCompanions(M.companions.moons, M.toCompanions.moons, ce, MOON_KEYS)
    const rings = blendCompanions(M.companions.rings, M.toCompanions.rings, ce, RING_KEYS)
    const air = {
      scaleHeight: lerp(M.companions.air.scaleHeight || M.toCompanions.air.scaleHeight, M.toCompanions.air.scaleHeight, ce),
      density: lerp(M.companions.air.density || M.toCompanions.air.density, M.toCompanions.air.density, ce),
    }
    // Data moves once the target's sketch is here, on a clock that ends with the numbers' when it can.
    const e = M.at === undefined ? 0 : out((now - M.at) / Math.max(MIN_BLEND_MS, BLEND_MS - (M.at - M.start)))
    const source = T ?? M.from
    const lines = { ...source.lines }
    let hatches = source.hatches
    let fields = M.fields
    if (T && M.swaps) {
      const S = M.swaps.same
      for (const [k, l] of Object.entries(M.swaps.lines)) if (l) lines[k] = e >= 1 ? T.lines[k] : { ...l, reach: e }
      if (Object.keys(M.swaps.hatches).length) {
        hatches = { ...T.hatches }
        for (const [k, l] of Object.entries(M.swaps.hatches)) if (l) hatches[k] = e >= 1 ? T.hatches[k] : { ...l, reach: e }
      }
      if (S.blend && M.fields && T.fields) {
        const see = visible()
        const solid = T.fields.body === 'solid'
        const needs: Needs = {
          coast: solid && see.coast && !S.coast,
          relief: solid && see.relief && !S.relief,
          climate: solid && see.climate && !(S.climate && S.coast),
          plates: solid && see.plates && S.platesBlend && !S.plates,
          bands: !solid && !S.bands,
          clouds: solid && !S.clouds,
        }
        const blended = e >= 1 ? T.fields : morpher.blender.blend(M.fields, T.fields, e, needs)!
        if (e < 1) {
          const traced = morpher.trace(blended, needs)
          for (const k of TRACED) if (traced[k]) lines[k] = traced[k]!
          if (traced.hatches) hatches = traced.hatches
        }
        // The frame's fields: blended where a blend ran, the target's where nothing differs.
        if (blended.body === 'solid' && T.fields.body === 'solid') {
          const t = T.fields
          fields = {
            ...t,
            span: blended.span,
            coast: needs.coast || needs.climate ? blended.coast : t.coast,
            relief: needs.relief ? blended.relief : t.relief,
            temperature: needs.climate ? blended.temperature : t.temperature,
            biomes: needs.climate ? blended.biomes : t.biomes,
            seaIce: needs.climate ? blended.seaIce : t.seaIce,
            plates: needs.plates ? blended.plates : t.plates,
            clouds: needs.clouds ? blended.clouds : t.clouds,
          }
        } else fields = blended
      } else fields = T.fields
    }
    const b = source.blueprint
    const blueprint = { ...b, axis: { ...b.axis, ...pose.axis }, sun: pose.sun as Blueprint['sun'], moons, rings, air } as Blueprint
    let cloudLevel = source.cloudLevel
    if (blueprint.body === 'solid' && M.toWeather) {
      // Cloud cover and storminess are numbers: the cover and the storms move from the click.
      const w0 = M.weather ?? M.toWeather
      const cover = lerp(w0.cover, M.toWeather.cover, ce),
        storminess = lerp(w0.storminess, M.toWeather.storminess, ce)
      const fromB = M.from.blueprint.body === 'solid' ? M.from.blueprint : undefined
      blueprint.weather = { ...blueprint.weather, cloudCover: cover, storminess }
      if (w0.seed === M.toWeather.seed && ce < 1) {
        blueprint.weather.storms = sketchStorms(M.toWeather.seed, cover, storminess)
        lines.storms = prep(stormLines(blueprint.weather.storms))
      }
      if (fromB && T?.blueprint.body === 'solid') {
        blueprint.seaLevel = lerp(fromB.seaLevel, T.blueprint.seaLevel, e)
        blueprint.landShare = lerp(fromB.landShare, T.blueprint.landShare, e)
      }
      const clouds = fields?.body === 'solid' ? fields.clouds : undefined
      if (clouds) {
        const target = T?.fields?.body === 'solid' ? T.fields.clouds : undefined
        const quantiles = clouds === target ? clouds.quantiles : cloudQuantiles(clouds.potential)
        cloudLevel = levelAt(quantiles, cover)
      }
      // Plates blending by index carry their numbers (centres, spins, crust) with them.
      if (fields?.body === 'solid' && T?.blueprint.body === 'solid' && M.swaps?.same.platesBlend) {
        const P = fields.plates
        blueprint.plates = {
          ...T.blueprint.plates,
          count: P.count,
          centre: P.centre,
          spin: P.spin,
          continental: P.continental as unknown as Uint8Array,
        }
      }
    }
    const prepared: Prepared = {
      ...source,
      blueprint,
      lines,
      hatches,
      fields,
      cloudLevel,
      outgoing: T ? M.from : undefined,
      reach: T ? e : undefined,
    }
    const finished = Boolean(T) && e >= 1 && pe >= 1 && ce >= 1
    return { prepared, pose, companions: ce, finished }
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
    const previous = mode(),
      left = address.step
    address = { ...address, step }
    if (push) history.pushState(null, '', url(address))
    enter(previous, left)
  }
  function setWorld(world: WorldDescription) {
    if (!address || worldKey(world) === worldKey(address.world)) return
    beginChange(world)
    const kindChanged = world.kind !== address.world.kind
    address = { ...address, world }
    history.replaceState(null, '', url(address))
    if (kindChanged) {
      steps = stepsFor(world)
      layers = layersFor(world).map(s => s.id as LayerId)
      renderHits()
    }
    maybePrepare()
    renderCard()
    invalidate()
  }
  /** The editor prepares the real planet while the last steps are read. */
  function maybePrepare() {
    if (!address) return
    // The real planet's main-thread share would land mid-fold: it starts when the sheets have settled.
    if (fold && mode() === 'sheets') return
    const last = layers.length - 1
    if (index() >= last) editor.prepare(address.world)
  }
  function enter(previous?: ReturnType<typeof mode>, left?: StepId) {
    if (styleDialog.open) styleDialog.close()
    if (address) root.dataset.step = address.step
    const leftStarted = stepStarted
    stepStarted = performance.now()
    renderHits()
    if (mode() !== previous) viewStarted = stepStarted
    steer(previous, left, leftStarted)
    contextKey = ''
    if (mode() === 'reveal') startReveal()
    else reveal = undefined
    maybePrepare()
    renderCard()
    invalidate()
  }
  /* --------------------------------------------------------------- fold --- */
  const isLayer = (id: StepId | undefined): id is LayerId => layers.includes(id as LayerId)
  /** Where the fold is now (0 the globe, 1 the sheets). */
  function foldAt(now: number) {
    if (!fold) return 0
    const span = Math.abs(fold.to - fold.from)
    return span ? fold.from + (fold.to - fold.from) * clamp01((now - fold.at) / (FOLD_MS * span)) : fold.to
  }
  /** Turn a running fold toward the sheets (1) or the globe (0), from where it is. */
  function retarget(to: 0 | 1) {
    if (!fold) return
    const now = performance.now()
    fold.from = foldAt(now)
    fold.to = to
    fold.at = now
    if (to === 0) fold.hot = clicked ?? hot
  }
  /**
   * Moving between a layer step's globe and the sheets folds one into the other;
   * a move during a fold turns it from where it is. Reduced motion cuts.
   */
  function steer(previous: ReturnType<typeof mode> | undefined, left: StepId | undefined, leftStarted: number) {
    const m = mode()
    if (still()) {
      fold = undefined
      return
    }
    const now = performance.now()
    if (m === 'sheets' || m === 'reveal') {
      if (fold) retarget(1)
      else if (m === 'sheets' && previous !== 'sheets' && previous !== 'reveal') {
        // From the globe of the step left, or (a first open, back from the editor) the last layer's.
        const fromPlate = previous === 'plate' && isLayer(left)
        fold = {
          from: 0,
          to: 1,
          at: now,
          step: fromPlate ? left : layers[layers.length - 1],
          started: fromPlate ? leftStarted : now - DRAW_IN_MS,
          frames: [],
          draws: [],
          begun: now,
        }
      }
    } else if (m === 'plate' && isLayer(address!.step)) {
      if (fold) {
        retarget(0)
        fold.step = address!.step
        fold.started = now - DRAW_IN_MS
      } else if (previous === 'sheets')
        fold = {
          from: 1,
          to: 0,
          at: now,
          step: address!.step,
          hot: clicked ?? hot,
          started: now - DRAW_IN_MS,
          frames: [],
          draws: [],
          begun: now,
        }
      // The globe arrives drawn: the fold draws its layers in.
      if (fold) stepStarted = now - DRAW_IN_MS
    }
  }
  function leave(outcome: 'complete' | 'skip') {
    if (!isOpen || !address || (outcome === 'complete' && !reveal?.left)) return
    const world = address.world
    // After the reveal the editor replaces it in history, so Back returns to All layers, not to another curl.
    const replace = address.step === 'reveal'
    reveal = undefined
    editor.open(world, replace)
    window.dispatchEvent(new CustomEvent('ogre-action', { detail: outcome }))
  }

  /* --------------------------------------------------------------- card --- */
  function renderCard() {
    if (!address) return
    const k = index()
    const step = steps[k]
    const world = address.world
    layersButton.hidden = step.id === 'layers'
    card.hidden = step.id === 'reveal' && !editorError
    const tech = techFor(step.id, worldKind(world.kind)!.body)
    const phone = phoneLayout.matches
    root.classList.toggle('wz-phone', phone)
    techBox.hidden = phone || !tech
    if (tech && !phone && techContent.dataset.step !== `${world.kind} ${step.id}`) {
      techContent.dataset.step = `${world.kind} ${step.id}`
      techContent.replaceChildren(techBody(tech))
      techContent.scrollTop = 0
    }
    if (step.id === 'reveal') {
      card.replaceChildren()
      if (editorError) {
        card.append(
          el('h2', { text: 'Planet preparation failed' }),
          el('p', { class: 'wz-body', role: 'alert', text: editorError }),
          el(
            'div',
            { class: 'wz-nav' },
            button(
              'Retry',
              'next',
              () => {
                editorError = undefined
                editor.prepare(world)
                renderCard()
                invalidate()
              },
              { class: 'primary wz-next' },
            ),
          ),
        )
        sizeCard()
      }
      return
    }
    fillCard(card, steps, k, world, phone, phone && techTab)
    sizeCard()
    canvas.setAttribute(
      'aria-label',
      `${step.title}: ${layerNumbers(layers[Math.min(k, layers.length - 1)] ?? 'seed', shown, world).join(', ')}`,
    )
  }
  /**
   * One step's card: the count (and a phone's tabs) and the title, a body of
   * text and choices (or, on a phone's second tab, how it works), and Back and
   * Next. Only the body scrolls, so the title and the buttons stay where they are.
   */
  function fillCard(target: HTMLElement, list: Step[], k: number, world: WorldDescription, phone: boolean, techShown: boolean) {
    const step = list[k]
    const tech = techFor(step.id, worldKind(world.kind)!.body)
    const count = list.length - 1 // The reveal has no card.
    const top = el(
      'div',
      { class: 'wz-top' },
      el('p', {
        class: 'wz-position',
        text: phone ? `${k + 1}/${count} · ${step.short}` : `Step ${k + 1} of ${count}`,
      }),
    )
    if (!phone) {
      const progress = el('div', { class: 'wz-progress', 'aria-hidden': 'true' })
      for (let i = 0; i < count; i++) progress.append(el('span', { class: i <= k ? 'filled' : '' }))
      top.append(progress)
    }
    const shownTech = techShown ? tech : undefined
    if (phone && tech) {
      const tabs = el('div', { class: 'wz-tabs', role: 'tablist', 'aria-label': 'What the card shows' })
      for (const [on, text] of [
        [false, 'Step'],
        [true, 'How it works'],
      ] as const)
        tabs.append(
          button(
            text,
            undefined,
            () => {
              if (techTab === on) return
              techTab = on
              renderCard()
              card.querySelector<HTMLElement>('.wz-tabs .selected')?.focus()
            },
            { role: 'tab', 'aria-selected': String(techShown === on), class: techShown === on ? 'selected' : '' },
          ),
        )
      top.append(tabs)
    }
    const body = el('div', { class: 'wz-body' })
    if (shownTech) body.append(techBody(shownTech))
    else if (step.text) body.append(el('p', { class: 'wz-text', text: step.text }))
    for (const choice of shownTech ? [] : step.choices) {
      if ('count' in choice) {
        body.append(countControl(choice.count, choice.label, choice.noun, world))
        continue
      }
      if (phone && choice.id === 'style') continue
      const options = optionsOf(world, choice)
      if (options.length < 2) {
        if (choice.id === 'style') body.append(el('p', { class: 'wz-description', text: worldKind(world.kind)!.description }))
        continue
      }
      const current = selected(world, choice.id)
      const group = el('div', {
        class: `wz-options${choice.id === 'kind' ? ' kinds' : ''}`,
        role: 'radiogroup',
        'aria-label': choice.label,
      })
      for (const option of options) {
        const on = option.id === current
        const isKind = choice.id === 'kind'
        const kind = isKind ? worldKind(option.id) : undefined
        const hasPopup = phone && kind && kind.styles.length > 1
        const b = button(
          option.label,
          isKind ? (option.id as IconName) : undefined,
          () => {
            const next = choose(world, choice.id, option.id)
            setWorld(next)
            if (hasPopup) openStyles(next)
          },
          {
            role: 'radio',
            'aria-checked': String(on),
            class: on ? 'selected' : '',
            title: kind?.description ?? option.label,
            ...(hasPopup ? { 'aria-haspopup': 'dialog' } : {}),
          },
        )
        group.append(b)
      }
      const label = choice.id === 'kind' ? undefined : el('span', { class: 'wz-label', text: choice.label })
      body.append(el('div', { class: choice.id === 'style' ? 'wz-choice wz-style' : 'wz-choice' }, label, group))
    }
    const next = list[k + 1]
    const nav = el('div', { class: 'wz-nav' })
    if (k > 0) nav.append(button('Back', 'prev', () => go(list[k - 1].id), { class: 'wz-back' }))
    if (next)
      nav.append(
        button(
          step.id === 'seed'
            ? 'Next'
            : next.id === 'reveal'
              ? world.kind === 'star'
                ? 'Reveal the star'
                : 'Roll up the planet'
              : `Next: ${next.short}`,
          'next',
          () => go(next.id),
          {
            class: 'primary wz-next',
          },
        ),
      )
    target.replaceChildren(top, el('h2', { text: step.title }), body, nav)
  }
  function openStyles(world: WorldDescription) {
    const kind = worldKind(world.kind)!
    const options = el('div', { class: 'wz-options', role: 'radiogroup', 'aria-label': 'Style' })
    for (const style of kind.styles) {
      const on = style.id === selected(world, 'style')
      options.append(
        button(
          style.label,
          undefined,
          () => {
            styleDialog.close()
            setWorld(choose(world, 'style', style.id))
          },
          { role: 'radio', 'aria-checked': String(on), class: on ? 'selected' : '' },
        ),
      )
    }
    styleDialog.replaceChildren(el('span', { class: 'wz-label', text: kind.label + ' style' }), options)
    const grid = card.querySelector('.wz-options.kinds')!.getBoundingClientRect()
    const body = card.querySelector('.wz-body')!.getBoundingClientRect()
    styleDialog.style.left = `${grid.left + grid.width / 2}px`
    styleDialog.style.top = `${(Math.max(grid.top, body.top) + Math.min(grid.bottom, body.bottom)) / 2}px`
    styleDialog.showModal()
    options.querySelector<HTMLButtonElement>('.selected')?.focus()
  }
  styleDialog.onclose = () => card.querySelector<HTMLButtonElement>('.kinds .selected')?.focus({ preventScroll: true })
  styleDialog.onclick = event => {
    const box = styleDialog.getBoundingClientRect()
    if (
      event.target === styleDialog &&
      (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
    )
      styleDialog.close()
  }
  /**
   * The card is one size on every step, the tallest any step of any
   * kind needs, so its title and buttons never move. A phone caps it at
   * a share of the screen and the body scrolls inside.
   */
  let cardSize = { key: '', height: 0 }
  function sizeCard() {
    if (!address || card.hidden) return
    const phone = phoneLayout.matches
    // Resize can fire before the media query's change handler applies the new layout.
    // renderCard measures again once the probe and the visible card share that layout.
    if (phone !== root.classList.contains('wz-phone')) return
    if (phone && landscape.matches) {
      card.style.height = '100%'
      return
    }
    const key = `${phone} ${phone ? stage.clientWidth : 0}`
    if (key !== cardSize.key) {
      const probe = el('section', { class: 'wz-card wz-probe', 'aria-hidden': 'true' })
      controls.append(probe)
      const world = address.world
      const worlds = new Map([[worldKind(world.kind)!.body, world]])
      for (const kind of WORLD_KINDS) if (!worlds.has(kind.body)) worlds.set(kind.body, choose(world, 'kind', kind.id))
      let height = 0
      for (const w of worlds.values())
        stepsFor(w).forEach((step, k, list) => {
          if (step.id === 'reveal') return
          fillCard(probe, list, k, w, phone, false)
          height = Math.max(height, probe.offsetHeight)
        })
      probe.remove()
      // Hidden, nothing measures: try again when the wizard shows.
      if (height) cardSize = { key, height }
      else return
    }
    const height = phone ? Math.min(cardSize.height, Math.floor(stage.clientHeight * 0.58)) : cardSize.height
    card.style.height = `${height}px`
  }
  /** A whole-number choice: step it or type it, within its range. */
  function countControl(key: CountKey, labelText: string, noun: string, world: WorldDescription) {
    const { value } = countOf(world, key)
    const [min, max] = countRange(key)
    const id = `wz-count-${key}`
    const noteId = `${id}-range`
    const input = el('input', { type: 'number', min, max, step: 1, value, id, 'aria-describedby': noteId })
    input.onchange = () => {
      const n = Number(input.value)
      if (!Number.isFinite(n)) {
        input.value = String(value)
        return
      }
      // Out of range clamps to the nearest end.
      const clamped = Math.round(Math.min(max, Math.max(min, n)))
      input.value = String(clamped)
      setWorld(withCount(world, key, clamped))
    }
    const less = button('', 'minus', () => setWorld(withCount(world, key, value - 1)), { title: `Fewer ${noun}`, class: 'wz-step' })
    const more = button('', 'plus', () => setWorld(withCount(world, key, value + 1)), { title: `More ${noun}`, class: 'wz-step' })
    less.disabled = value <= min
    more.disabled = value >= max
    return el(
      'div',
      { class: 'wz-choice' },
      el('label', { for: id, text: labelText }),
      el('div', { class: 'wz-count' }, less, input, more),
      el('p', { class: 'wz-note', id: noteId, text: `Minimum ${min}, maximum ${max} ${noun}.` }),
    )
  }

  /* ---------------------------------------------------------- layer hits --- */
  let hitsKey = ''
  /** One button per layer, rebuilt when the steps or the view change; placed over the drawing each frame. */
  function renderHits() {
    hits.replaceChildren()
    hitsKey = ''
    const m = mode()
    if (m === 'reveal') return
    layers.forEach((id, k) => {
      const b = el('button', {
        type: 'button',
        class: 'wz-hit',
        'data-layer': id,
        'aria-label': `${String(k + 1).padStart(2, '0')} ${layerTitle(id)}: open this step`,
        title: layerTitle(id),
      })
      if (id === address?.step) b.setAttribute('aria-current', 'step')
      b.onclick = () => {
        // The gather keeps the clicked sheet lit; removing the focused button blurs it before the fold starts.
        clicked = id
        go(id)
        clicked = hot = undefined
      }
      const on = () => {
        if (hot === id) return
        hot = id
        invalidate()
      }
      const off = () => {
        if (hot !== id) return
        hot = undefined
        invalidate()
      }
      b.onpointerenter = on
      b.onfocus = on
      b.onpointerleave = off
      b.onblur = off
      hits.append(b)
    })
  }
  function placeHits(g: ReturnType<typeof geometry>) {
    const m = mode()
    const key = [m, address?.step, g.W, g.H, layers.join()].join()
    if (key === hitsKey) return
    hitsKey = key
    const buttons = [...hits.children] as HTMLButtonElement[]
    const put = (b: HTMLButtonElement, x: number, y: number, w: number, h: number) => {
      b.hidden = false
      Object.assign(b.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
    }
    buttons.forEach(b => (b.hidden = true))
    if (m === 'plate') {
      const base = plateGeometry(g)
      if (base.phone) return
      const rowH = Math.min(62, (g.free.h - 100) / layers.length)
      const top = g.free.y + Math.max(40, (g.free.h - rowH * layers.length) / 2 - 30)
      layers.forEach((_, k) => put(buttons[k], base.legendX - 4, top + k * rowH + 8 - 13, base.legendW + 8, rowH - 2))
    } else if (m === 'sheets') {
      // A band per sheet, from its label across the sheet, between the neighbouring sheets' middles.
      const L = sheetLayout(g)
      const ys = layers.map((_, k) => sheetLabelPoint(sheetMap(L, k))[1])
      layers.forEach((_, k) => {
        const below = k > 0 ? (ys[k] + ys[k - 1]) / 2 : ys[k] + (ys[k] - (ys[k + 1] ?? ys[k] - 40)) / 2
        const above = k < layers.length - 1 ? (ys[k] + ys[k + 1]) / 2 : ys[k] - (ys[k - 1] - ys[k]) / 2
        put(buttons[k], g.free.x, Math.min(above, below), g.free.w, Math.abs(below - above))
      })
    }
  }

  /* ------------------------------------------------------------- layout --- */
  type Box = { x: number; y: number; w: number; h: number }
  function geometry() {
    const W = stage.clientWidth,
      H = stage.clientHeight
    const phone = phoneLayout.matches
    const c = card.hidden ? undefined : controls.getBoundingClientRect(),
      s = stage.getBoundingClientRect()
    let free: Box
    if (phone && landscape.matches) free = { x: 0, y: 0, w: c ? c.left - s.left : W, h: H }
    else if (phone) free = { x: 0, y: 0, w: W, h: c ? Math.max(200, c.top - s.top) : H }
    else free = c ? { x: c.right - s.left + 12, y: 0, w: W - (c.right - s.left) - 12, h: H } : { x: 0, y: 0, w: W, h: H }
    return { W, H, phone, free, stageRect: s }
  }
  function plateGeometry(g: ReturnType<typeof geometry>) {
    const { free, phone } = g
    if (phone) {
      const r = Math.min(free.w * 0.4, (free.h - 84) * 0.42)
      return { cx: free.x + free.w / 2, cy: free.y + 58 + (free.h - 58) / 2, r, legendX: 0, legendW: 0, phone }
    }
    const legendW = Math.min(330, Math.max(175, free.w * 0.3))
    const legendX = free.x + free.w - legendW - 24
    const globeW = legendX - free.x - 40
    const r = Math.min(globeW * 0.4, free.h * 0.33)
    return { cx: free.x + globeW / 2 + 10, cy: free.y + free.h * 0.47, r, legendX, legendW, phone }
  }
  /** On the orbit step the globe shrinks until the outermost moon fits. */
  function plateRadius(
    base: { cx: number; r: number; legendX: number; phone: boolean },
    g: ReturnType<typeof geometry>,
    step: StepId | undefined = address?.step,
  ) {
    const drawn = current?.prepared ?? shown
    if (step !== 'orbit' || !drawn) return base.r
    const half = base.phone ? g.free.w / 2 - 14 : Math.min(base.cx - g.free.x, base.legendX - base.cx) - 24
    const fit = (c: Companions) =>
      Math.min(base.r, half / Math.max(1.15, ...c.moons.map(m => m.orbit + m.radius * 2), ...c.rings.map(r => r.outer)))
    // While companions change, the globe resizes on their clock, from the old fit to the new.
    if (current && morph) return lerp(fit(morph.companions), fit(morph.toCompanions), current.companions)
    return fit(drawn.blueprint)
  }
  function pose(): Pose {
    if (current) return current.pose
    if (shown) return shown.blueprint
    const r = resolveWorld(address!.world)
    return { axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase }, sun: r.sunDirection }
  }

  /* ------------------------------------------------------------ drawing --- */
  function invalidate() {
    urgent = true
    request()
  }
  /** Ask for a frame the turn alone needs: these are drawn at SPIN_FPS, not at the screen's rate. */
  function request() {
    if (!raf && isOpen) raf = requestAnimationFrame(frame)
  }
  /**
   * Advance the globe's turn and say what it needs: 0 nothing, 1 steady frames, 2 every frame.
   * The globe turns on every layer step, whatever the pointer does. A legend row under the
   * pointer or the keyboard focus draws the leaders in, and they ride with the turning globe
   * (see drawPlateText); with nothing on the legend they draw back. A fold holds the turn (and
   * undoes it on the way to the sheets, see turnedBy); reduced motion never turns and keeps
   * the leaders.
   */
  function turnGlobe(now: number): 0 | 1 | 2 {
    const dt = Math.min(50, now - (spinAt || now))
    spinAt = now
    if (still()) {
      spinSpeed = 0
      leaderReach = 1
      return 0
    }
    if (frozen !== undefined || heldView) return 0
    if (fold || mode() !== 'plate') {
      spinSpeed = 0
      // The sheets and the reveal draw the planet unturned.
      if (!fold) spin = leaderReach = 0
      return 0
    }
    const shown = hot !== undefined ? 1 : 0
    const changing = spinSpeed < 1 || leaderReach !== shown
    spinSpeed = Math.min(1, spinSpeed + dt / SPIN_EASE_MS)
    leaderReach = clamp01(leaderReach + ((shown ? 1 : -1) * dt) / LEADER_MS)
    spin += (SPIN_RATE * spinSpeed * dt) / 1000
    if (spin > Math.PI) spin -= Math.PI * 2
    return changing ? 2 : 1
  }
  /** How far the globe is turned this frame: a fold toward the sheets undoes the turn the short way round. */
  function turnedBy() {
    return fold ? spin * (1 - ease(clamp01(foldAt(frameNow) / SPIN_UNWIND))) : spin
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
  /** This frame's morph state, while a choice is changing the world. */
  let current: Frame | undefined
  function frame(now: number) {
    raf = 0
    if (!isOpen || !address) return
    if (!urgent && performance.now() - painted < 1000 / SPIN_FPS - 2) return request()
    urgent = false
    work(performance.now() + SLICE_MS)
    const started = performance.now()
    now = frameNow = painted = started
    const turning = turnGlobe(now)
    current = morph ? morphFrame(now) : undefined
    if (morph && current) {
      const M = morph
      M.metric.firstFrameMs ??= started - M.start
      if (M.lastFrame !== undefined) M.metric.frameMs.push(started - M.lastFrame)
      M.lastFrame = started
      if (current.finished) {
        // Settled: the target's drawing takes over; the morph's last frame was exactly it.
        const full = M.target!
        remember(M.toKey, full)
        M.metric.finalMs = started - M.start
        metrics.changes.push(M.metric)
        morph = undefined
        current = undefined
        shown = full
        shownKey = M.toKey
        contextKey = ''
        renderCard()
      }
    }
    const dpr = resize()
    const g = geometry()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, g.W, g.H)
    let animating = false
    const m = mode()
    if (fold) {
      const u = foldAt(now)
      const F = fold
      if (F.last !== undefined) F.frames.push(started - F.last)
      F.last = started
      if (u === F.to) {
        // The fold is over: the view it ends on draws from here, and its first frame is the fold's last.
        metrics.folds.push({ to: F.to, ms: started - F.begun, frameMs: F.frames, drawMs: F.draws })
        fold = undefined
        if (F.to === 1) viewStarted = now - 60000
        else stepStarted = now - DRAW_IN_MS
        contextKey = ''
        maybePrepare()
      } else {
        animating = drawFold(now, g, dpr, u)
        if (reveal) reveal.start = now
        F.draws.push(performance.now() - started)
      }
    }
    if (fold) {
      // Drawn above.
    } else if (m === 'plate') animating = drawPlate(now, g, dpr)
    else if (m === 'sheets') animating = drawSheets(now, g)
    else {
      const started = performance.now()
      animating = drawReveal(now, g)
      if (reveal && animating) metrics.curlDraw.push(performance.now() - started)
    }
    if (morph) animating = true
    placeHits(g)
    if (metrics.firstGraticule === undefined) metrics.firstGraticule = performance.now() - metrics.opened
    if (morph) morph.metric.drawMs.push(performance.now() - started)
    if (animating || turning === 2) invalidate()
    else if (turning) request()
  }

  /** All layer steps show the same projected pole angle. Only the radius changes to fit orbits. */
  function plateView(g: ReturnType<typeof geometry>, step: StepId) {
    const base = plateGeometry(g)
    const target = plateRadius(base, g, step)
    // A morph resizes on its own eased clock; a step change eases the radius here.
    if (!radius || still() || current) radius = target
    radius += (target - radius) * 0.18
    if (Math.abs(target - radius) < 0.3) radius = target
    const facing = axisViewPose(heldView ?? pose())
    // The planet turns under a sun that stays where it is on screen.
    const by = turnedBy()
    const P = by ? { axis: { ...facing.axis, spinPhase: facing.axis.spinPhase + by }, sun: facing.sun } : facing
    return { base, target, P, map: new GlobeMap(base.cx, base.cy, radius).turn(P) }
  }
  /**
   * A layer step's plate. `keep` below 1 draws the plate's own marks back (the
   * fold to the sheets): layers retract, the legend un-types, leaders, axis and
   * section shrink away.
   */
  function drawPlate(
    now: number,
    g: ReturnType<typeof geometry>,
    dpr: number,
    step: StepId = address!.step,
    keep = 1,
    view = plateView(g, step),
    started = stepStarted,
  ) {
    const { base, target, map } = view
    const active = Math.max(0, layers.indexOf(step as LayerId))
    const activeId = layers[active]
    const drawIn = still() ? 1 : ease(clamp01((now - started) / DRAW_IN_MS))
    // A first drawing draws in; a new world arrives through a morph instead.
    const refresh = still() || !dataStarted ? 1 : ease(clamp01((now - dataStarted) / 500))
    const focusProgress = Math.min(drawIn, Math.max(refresh, drawIn < 1 ? 0 : 1))
    const t = clock(now)
    const options = {
      layers,
      active,
      progress: (k: number) => (k === active ? focusProgress : 1) * keep,
      t,
      alpha: 1,
      section: !g.phone || g.H > 560,
      keep,
    }
    const drawn = current ? current.prepared : shown
    if (onlyLayer) {
      // Measurement: one layer alone, as it is drawn on this plate.
      const k = layers.indexOf(onlyLayer)
      drawLayer(ctx, onlyLayer, drawn, map, { c: k === active ? ACC : INK, a: 1, prog: 1, t, focus: k === active, age: active - k })
      return true
    }
    // Context (every layer but the active one, the axis and the legend) is drawn on its own canvas and
    // composited, settled or not, so a morph's frames and the settled drawing are made the same way.
    const changing = current || keep < 1
    const key = [shownKey, step, g.W, g.H, radius.toFixed(2), dpr, hot, turnedBy(), leaderReach].join()
    if (changing || key !== contextKey) {
      contextKey = changing ? '' : key
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      cctx.clearRect(0, 0, g.W, g.H)
      drawGlobe(cctx, drawn, map, { ...options, part: 'context' })
      drawAxis(cctx, map, 1, base.phone ? g.free.w - 12 : base.legendX - 24, keep)
      drawPlateText(cctx, map, base, g, active, 1, drawn, keep)
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(context, 0, 0)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawGlobe(ctx, drawn, map, { ...options, part: 'focus' })
    if (changing) return true
    const moving = activeId === 'weather' || activeId === 'flow'
    return drawIn < 1 || refresh < 1 || radius !== target || now < leadersUntil || (moving && !still() && frozen === undefined)
  }

  /** Legend and numbered callouts. */
  function drawPlateText(
    c: CanvasRenderingContext2D,
    map: GlobeMap,
    base: ReturnType<typeof plateGeometry>,
    g: ReturnType<typeof geometry>,
    active: number,
    alpha: number,
    drawn: Prepared | undefined,
    keep = 1,
  ) {
    if (keep <= 0) return
    const world = address!.world
    // Drawing back: text un-types from its end, lines shrink toward where they start.
    const typed = (text: string) => (keep >= 1 ? text : text.slice(0, Math.round(text.length * keep)))
    const label = (
      cc: CanvasRenderingContext2D,
      text: string,
      x: number,
      y: number,
      colour: string,
      a: number,
      align?: CanvasTextAlign,
      font?: string,
    ) => labelAt(cc, typed(text), x, y, colour, a, align, font)
    // Leaders are drawn while the legend is pointed at (see turnGlobe), growing from their anchors.
    const reach = keep * ease(leaderReach)
    const shrink = <T extends { ax: number; ay: number; ex: number; ey: number }>(l: T, by = reach): T =>
      by >= 1 ? l : { ...l, ex: l.ax + (l.ex - l.ax) * by, ey: l.ay + (l.ey - l.ay) * by }
    if (base.phone) {
      // One callout: the active layer, labelled across the top.
      const id = layers[active]
      const numbers = layerNumbers(id, drawn, world)
      const y = g.free.y + 18
      badge(c, 22, y, active + 1, ACC, alpha, keep)
      label(c, layerTitle(id).toUpperCase(), 36, y, ACC, alpha, 'left', '600 11px ui-monospace, "SF Mono", Menlo, monospace')
      label(c, numbers.join(' · '), 36, y + 17, INK, alpha * 0.72, 'left', '10px ui-monospace, "SF Mono", Menlo, monospace')
      const [leader] = reach > 0 ? placeLeaders([{ index: active, id, y: y + 30, x: Math.min(g.free.w - 30, base.cx) }], drawn, map, 0) : []
      if (leader) drawLeader(c, shrink(leader), ACC, alpha)
      return
    }
    const rowH = Math.min(62, (g.free.h - 100) / layers.length)
    const top = g.free.y + Math.max(40, (g.free.h - rowH * layers.length) / 2 - 30)
    const rows = layers.map((id, k) => ({ index: k, id, y: top + k * rowH + 8 }))
    label(c, 'LAYERS', base.legendX, top - 22, INK, alpha * 0.7, 'left', '600 10px ui-monospace, "SF Mono", Menlo, monospace')
    c.strokeStyle = rgba(INK, alpha * 0.18)
    c.lineWidth = 1
    c.beginPath()
    c.moveTo(base.legendX, top - 10)
    c.lineTo(base.legendX + base.legendW * keep, top - 10)
    c.stroke()
    // On the turning globe a leader rides with its anchor and draws back into it as that nears the
    // limb; the row's next anchor then draws its own leader in. Nothing slides from one anchor to another.
    const reached: LegendRow[] = rows.filter(r => r.index <= active).reverse()
    const leaders = reach > 0 ? placeLeaders(reached, drawn, map, base.legendX, k => picks.get(k)?.pick) : []
    const draw = (leader: Leader, by: number) =>
      by > 0 && drawLeader(c, shrink(leader, by), leader.index === active ? ACC : INK, alpha * (leader.index === active ? 1 : 0.55), by)
    const taken: typeof picks = new Map()
    for (const leader of leaders) {
      const had = picks.get(leader.index)
      // Leaders that come with the rest of them (or without motion) need no drawing in of their own.
      const at = had?.pick === leader.pick ? had.at : still() || leaderReach < 1 ? -Infinity : frameNow
      const own = ease(clamp01((frameNow - at) / LEADER_MS)) * ease(leader.hold)
      taken.set(leader.index, { pick: leader.pick, at, own })
      leadersUntil = Math.max(leadersUntil, at + LEADER_MS)
      draw(leader, reach * own)
    }
    // A row gives its anchor up for a better placed one, or when its leader would cross another:
    // the leader it had draws back into that anchor (not while the world itself is changing).
    for (const [k, had] of picks) {
      const row = reached.find(r => r.index === k)
      if (row && had.own > 0 && taken.get(k)?.pick !== had.pick && !current && !still())
        retired.push({ row, pick: had.pick, at: frameNow, from: had.own })
    }
    retired = retired.filter(r => {
      const by = reach * r.from * (1 - ease(clamp01((frameNow - r.at) / LEADER_MS)))
      const leader = by > 0 && !current ? leaderTo(r.row, r.pick, drawn, map, base.legendX) : undefined
      if (!leader) return false
      leadersUntil = Math.max(leadersUntil, r.at + LEADER_MS)
      draw(leader, by)
      return true
    })
    picks = taken
    for (const row of rows) {
      const k = row.index,
        reached = k <= active,
        on = k === active
      const colour = on || row.id === hot ? ACC : INK
      const a = alpha * (on || row.id === hot ? 1 : reached ? 0.86 : 0.58)
      if ((on || row.id === hot) && keep >= 1) {
        c.beginPath()
        c.roundRect(base.legendX - 6, row.y - 13, base.legendW + 12, rowH - 4, controlRadius)
        if (on) {
          c.fillStyle = rgba(ACC, alpha * 0.08)
          c.fill()
        }
        if (row.id === hot) {
          c.strokeStyle = rgba(ACC, alpha * 0.45)
          c.lineWidth = 1
          c.stroke()
        }
      }
      badge(c, base.legendX + 9, row.y, k + 1, colour, a, keep)
      label(c, layerTitle(row.id), base.legendX + 26, row.y, colour, a, 'left', `${on ? 600 : 500} 13px system-ui, sans-serif`)
      if (!reached) continue
      layerNumbers(row.id, drawn, world).forEach((line, j) =>
        label(c, line, base.legendX + 26, row.y + 17 + j * 14, INK, a * 0.75, 'left', '10.5px ui-monospace, "SF Mono", Menlo, monospace'),
      )
    }
  }
  function badge(c: CanvasRenderingContext2D, x: number, y: number, n: number, colour: string, a: number, keep = 1) {
    if (keep >= 1) {
      c.beginPath()
      c.arc(x, y, 8, 0, Math.PI * 2)
      c.fillStyle = rgba(BG, 1)
      c.fill()
    }
    c.beginPath()
    c.arc(x, y, 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * keep)
    c.strokeStyle = rgba(colour, a)
    c.lineWidth = 1
    c.stroke()
    if (keep > 0.5) label(c, String(n), x, y + 0.5, colour, a, 'center', '600 9.5px ui-monospace, "SF Mono", Menlo, monospace')
  }
  /** A leader and the dot on its anchor; the dot grows with the first fifth of the line (`drawn`). */
  function drawLeader(
    c: CanvasRenderingContext2D,
    l: { ax: number; ay: number; ex: number; ey: number },
    colour: string,
    a: number,
    drawn = 1,
  ) {
    c.lineCap = 'round'
    c.strokeStyle = rgba(colour, a * 0.85)
    c.lineWidth = 0.8
    c.beginPath()
    c.moveTo(l.ax, l.ay)
    c.lineTo(l.ex, l.ey)
    c.stroke()
    c.beginPath()
    c.arc(l.ax, l.ay, 2.6 * Math.min(1, drawn * 5), 0, Math.PI * 2)
    c.fillStyle = rgba(colour, a)
    c.fill()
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
  function sheetLabel(
    c: CanvasRenderingContext2D,
    m: SheetMap,
    k: number,
    id: LayerId,
    g: ReturnType<typeof geometry>,
    a: number,
    typed = 1,
    ink = id === hot ? ACC : INK,
  ) {
    if (typed <= 0) return
    const [x, y] = sheetLabelPoint(m)
    // Typing in: text grows from its start, the tick from the sheet.
    const label = (
      cc: CanvasRenderingContext2D,
      text: string,
      x: number,
      y: number,
      colour: string,
      a: number,
      align?: CanvasTextAlign,
      font?: string,
    ) => labelAt(cc, typed >= 1 ? text : text.slice(0, Math.round(text.length * typed)), x, y, colour, a, align, font)
    const numbers = layerNumbers(id, current?.prepared ?? shown, address!.world)
    const mono = g.phone ? '9.5px ui-monospace, "SF Mono", Menlo, monospace' : '11px ui-monospace, "SF Mono", Menlo, monospace'
    const n = String(k + 1).padStart(2, '0')
    if (g.phone) {
      // Phones: number and one word, left of the sheet's near corner.
      label(c, `${n} ${layerTitle(id, true).toUpperCase()}`, 10, y - 4, ink, a * 0.9, 'left', `600 ${mono}`)
      return
    }
    c.strokeStyle = rgba(INK, a * 0.35)
    c.lineWidth = 0.8
    c.beginPath()
    c.moveTo(x - 6, y)
    c.lineTo(x - 6 - 12 * typed, y)
    c.stroke()
    label(c, `${n}  ${layerTitle(id).toUpperCase()}`, x - 24, y - 7, ink, a * 0.95, 'right', `600 ${mono}`)
    label(c, numbers[0] ?? '', x - 24, y + 8, ink, a * 0.55, 'right', '10px ui-monospace, "SF Mono", Menlo, monospace')
  }
  function drawSheets(now: number, g: ReturnType<typeof geometry>) {
    const L = sheetLayout(g)
    const t = clock(now)
    let animating = false
    layers.forEach((id, k) => {
      // Sheets rise into place one after another; nothing fades.
      const rise = still() ? 1 : ease(clamp01((now - viewStarted - k * 55) / 420))
      if (rise < 1) animating = true
      const m = sheetMap(L, k)
      m.lift -= (1 - rise) * 0.6
      const a = 1
      sheetFrame(ctx, m, id === hot ? ACC : INK, a, 0.92 * a)
      drawSheetLayer(ctx, id, current?.prepared ?? shown, m, {
        c: id === hot ? ACC : INK,
        a: a * 0.95,
        prog: 1,
        t,
        focus: true,
        age: 0,
        sheet: true,
      })
      sheetLabel(ctx, m, k, id, g, a)
    })
    if ((layers.some(id => id === 'weather' || id === 'flow') && !still() && frozen === undefined) || current) animating = true
    return animating
  }

  /**
   * A frame of the fold at u (0 the step's globe, 1 the sheets): the plate's
   * own marks draw back while each layer draws in as a sheet wrapped on the
   * globe (to u 0.2); the globe un-pinches into a tube and unrolls flat as it
   * turns to the sheets' tilt and moves to their place (0.2 to 0.62); then
   * the sheets' frames draw in and the sheets lift apart into the stack, each
   * label typing in (0.5 to 1). Both ends are the views' own drawings.
   */
  function drawFold(now: number, g: ReturnType<typeof geometry>, dpr: number, u: number) {
    const F = fold!
    const drawn = current ? current.prepared : shown
    // Nothing to fold yet (a first open): hold at the globe.
    if (!drawn) {
      F.from = u
      F.at = now
    }
    const view = plateView(g, F.step)
    const keep = 1 - ease(clamp01(u / 0.2))
    if (keep > 0) drawPlate(now, g, dpr, F.step, keep, view, F.started)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const grow = ease(clamp01((u - 0.03) / 0.2)),
      pinch = 1 - ease(clamp01((u - 0.2) / 0.28)),
      roll = 1 - ease(clamp01((u - 0.32) / 0.28)),
      turnT = ease(clamp01((u - 0.22) / 0.38)),
      move = ease(clamp01((u - 0.2) / 0.42)),
      frameT = ease(clamp01((u - 0.5) / 0.2)),
      tint = ease(clamp01((u - 0.2) / 0.3))
    const L = sheetLayout(g)
    const turn = poseTurn(view.P)
    const s = blendTurn(turn.s, rotX(-TILT), turnT)
    const ez = [s[2], s[5], s[8]]
    // The tube (π radii tall) starts no taller than the globe it came from.
    const tall = Math.PI / 2 + (1 - Math.PI / 2) * pinch
    const start = Math.min(radius, (radius * 1.15) / tall)
    // The sun on the planet as the turned globe has it (the sheets' own once the turn is undone).
    const sun = view.map.sun
    const n = layers.length,
      stagger = n > 1 ? Math.min(0.02, 0.18 / (n - 1)) : 0
    const lit = F.to === 1 ? hot : F.hot
    const t = clock(now)
    layers.forEach((id, k) => {
      const sep = ease(clamp01((u - 0.56 - k * stagger) / 0.26))
      const m = new SheetMap()
      m.s = s
      m.e = s
      m.lon0 = turn.lon0
      m.roll = roll
      m.pinch = pinch
      m.perspective = SHEET_PERSPECTIVE * turnT
      m.unit = start + (L.unit - start) * move
      m.cx = view.base.cx + (L.cx - view.base.cx) * move
      m.cy = view.base.cy + (L.cy - view.base.cy) * move
      m.sun = sun
      m.C = [-ez[0] * (1 - roll), -ez[1] * (1 - roll), -ez[2] * (1 - roll)]
      m.lift = (k - (n - 1) / 2) * L.pitch * sep
      // The step's layer keeps the accent on the globe; on the sheets only a highlighted one has it.
      const c = mixColour(id === F.step ? ACC : INK, id === lit ? ACC : INK, tint)
      // Sheets above the bottom one only cover what is below them once they are apart.
      sheetFrame(ctx, m, c, 1, 0.92 * frameT * (k === 0 ? 1 : sep), frameT)
      const flat = id === 'air' || id === 'orbit'
      drawSheetLayer(ctx, id, drawn, m, { c, a: 0.95, prog: flat ? sep : grow, t, focus: true, age: 0, sheet: true })
      sheetLabel(ctx, m, k, id, g, 1, sep, c)
    })
    return true
  }

  /* ------------------------------------------------------------- reveal --- */
  function startReveal() {
    editorError = undefined
    reveal = { start: performance.now() }
    metrics.curl = []
    metrics.curlDraw = []
  }
  let lastRevealFrame = 0
  function drawReveal(now: number, g: ReturnType<typeof geometry>) {
    if (!reveal || !address) return false
    const dataReady = !morph && shownKey === worldKey(address.world)
    if (!dataReady) {
      // The data is still coming: hold the stack (or the graticule) until it is here.
      reveal.start = now
      drawSheets(now, g)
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
    if (editorError) return false
    // Hold on the globe until the editor shows the planet, then cross-fade to it.
    const ready = editor.ready(address.world)
    if (ready && !reveal.left) {
      reveal.left = true
      root.classList.add('leaving')
      setTimeout(() => leave('complete'), still() ? 0 : FADE_MS)
    }
    return !ready
  }

  /* ------------------------------------------------------------- public --- */
  window.addEventListener('resize', () => {
    if (styleDialog.open) styleDialog.close()
    sizeCard()
    contextKey = ''
    invalidate()
  })
  reduced.addEventListener('change', invalidate)
  phoneLayout.addEventListener('change', () => {
    renderCard()
    invalidate()
  })
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (
      !isOpen ||
      !address ||
      styleDialog.open ||
      event.target instanceof HTMLInputElement ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return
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
      const left = isOpen ? address?.step : undefined
      const key = worldKey(next.world)
      // Another world (Back, Forward or New planet): morph to it from what is drawn, or start its first drawing.
      if (key !== (morph?.toKey ?? shownKey)) {
        if (shown || morph) beginChange(next.world)
        else {
          const ready = instant(next.world)
          if (ready) show(ready, key)
          else want(next.world)
        }
      }
      const kindChanged = !address || address.world.kind !== next.world.kind
      address = next
      if (kindChanged || !steps.length) {
        steps = stepsFor(next.world)
        layers = layersFor(next.world).map(s => s.id as LayerId)
      }
      if (push) history.pushState(null, '', url(next))
      enter(previous, left)
      if (reveal && previous === 'reveal') reveal = { start: performance.now() }
    },
    preparationFailed(error: string) {
      if (!isOpen || address?.step !== 'reveal') return
      editorError = error
      renderCard()
      invalidate()
    },
    hide() {
      if (styleDialog.open) styleDialog.close()
      isOpen = false
      reveal = undefined
      root.hidden = true
      root.classList.remove('leaving')
      delete root.dataset.step
      delete document.body.dataset.wizard
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    },
  }
}
export type Wizard = ReturnType<typeof createWizard>
