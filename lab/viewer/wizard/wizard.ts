import './wizard.css'
import {
  createBlueprint,
  resolveWorld,
  WORLD_KINDS,
  worldKind,
  type Blueprint,
  type BlueprintPreview,
  type WorldDescription,
} from 'planetory'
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
  type Lines,
  type Pose,
  type Prepared,
} from './draw.js'
import type { Fields } from './fields.js'
import {
  ALL_NEEDS,
  blendCompanions,
  Blender,
  blendPose,
  fingerprint,
  MOON_KEYS,
  Morpher,
  RING_KEYS,
  snapshot,
  warmHatching,
  warmMorph,
  type MorphLines,
  type MorphMoon,
  type MorphRing,
  type Needs,
  type TracedLines,
} from './morph.js'
import {
  countOf,
  countRange,
  layersFor,
  nearbyWorlds,
  optionsOf,
  selected,
  choose,
  stepsFor,
  withCount,
  withSeed,
  wizardQuery,
  type CountKey,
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
    el('div', { class: 'wz-brand' }, icon('world'), el('strong', { text: 'Planetory' })),
    rail,
    el('div', { class: 'wz-actions' }, layersButton, skipButton),
  )
  const canvas = el('canvas', { class: 'wz-canvas', role: 'img' })
  const card = el('section', { class: 'wz-card', 'aria-live': 'polite' })
  const stage = el('div', { class: 'wz-stage' }, canvas, card)
  root.classList.add('wizard')
  root.replaceChildren(head, stage)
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
  /** Smoothed globe radius on the plate (it shrinks to fit orbits). */
  let radius = 0
  const cache = new Map<string, Prepared>()
  const previews = new Map<string, { fields: Fields; blueprint: BlueprintPreview }>()
  const morpher = new Morpher()
  /** Bodies whose morph code has run once (see warmMorph). */
  const warmed = new Set<string>()
  const refiner = new Blender()
  type Change = {
    change: string
    prefetched: boolean
    instant: boolean
    firstFrameMs?: number
    finalMs?: number
    frameMs: number[]
    drawMs: number[]
  }
  const metrics: {
    firstGraticule?: number
    firstData?: number
    curl: number[]
    curlDraw: number[]
    blueprint: number[]
    preview: number[]
    cancelled: number
    changes: Change[]
    opened: number
  } = {
    curl: [],
    curlDraw: [],
    blueprint: [],
    preview: [],
    cancelled: 0,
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
      busyWorkers: slots.filter(s => s.job).length,
      queued: queue.length,
    }),
    /** Measurement switches: turn preparing ahead off or on, and forget every prepared world but the one on screen. */
    prefetching(on: boolean) {
      prefetchOn = on
      if (!on) queue = queue.filter(j => j.now)
    },
    forget() {
      for (const key of [...cache.keys()]) if (key !== shownKey) cache.delete(key)
      previews.clear()
    },
  }
  let prefetchOn = true

  /* ------------------------------------------------------------ workers --- */
  // A few workers build blueprints: the world the reader asked for first (with a quick
  // preview), the step's other options on idle workers. Prefetch work that is in the way
  // of a reader's request is cancelled.
  const WORKERS = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2))
  type Job = { key: string; world: WorldDescription; now: boolean; id?: number; started?: number }
  type Slot = { worker: Worker; job?: Job }
  const slots: Slot[] = []
  let queue: Job[] = []
  let jobId = 0
  function spawn(slot?: Slot): Slot {
    const s: Slot = slot ?? { worker: undefined as unknown as Worker }
    s.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    s.worker.onmessage = (event: MessageEvent<WizardResult>) => receive(s, event.data)
    if (!slot) slots.push(s)
    return s
  }
  function receive(slot: Slot, result: WizardResult) {
    const job = slot.job
    if (!job || result.id !== job.id) return
    if (result.stage === 'preview') {
      metrics.preview.push(result.ms)
      previews.set(job.key, { fields: result.fields, blueprint: result.preview })
      arrived(job.key)
      return
    }
    slot.job = undefined
    if (result.stage === 'error') console.error('Blueprint failed', result.error)
    else {
      metrics.blueprint.push(result.timings.blueprint + result.timings.art)
      remember(job.key, prepare(result.blueprint, result.art, result.fields))
      arrived(job.key)
    }
    pump()
  }
  function remember(key: string, prepared: Prepared) {
    cache.delete(key)
    cache.set(key, prepared)
    while (cache.size > 16) {
      const oldest = cache.keys().next().value!
      cache.delete(oldest)
      previews.delete(oldest)
    }
  }
  /** A prepared world, freshly used (the cache forgets the least recently used). */
  function recall(key: string) {
    const hit = cache.get(key)
    if (hit) remember(key, hit)
    return hit
  }
  function pump() {
    while (queue.length) {
      const job = queue[0]
      let slot = slots.find(s => !s.job)
      if (!slot && slots.length < WORKERS) slot = spawn()
      if (!slot && job.now) {
        // A reader is waiting: stop a worker that is only preparing ahead.
        const ahead = slots.find(s => s.job && !s.job.now)
        if (ahead) {
          ahead.worker.terminate()
          ahead.job = undefined
          spawn(ahead)
          metrics.cancelled++
          slot = ahead
        }
      }
      if (!slot) return
      queue.shift()
      job.id = ++jobId
      job.started = performance.now()
      slot.job = job
      slot.worker.postMessage({ id: job.id, world: job.world, preview: job.now } satisfies WizardRequest)
    }
  }
  /** The reader asked for this world: first in line, with a preview. */
  function want(world: WorldDescription) {
    const key = worldKey(world)
    if (cache.has(key)) return
    const running = slots.find(s => s.job?.key === key)
    if (running) {
      running.job!.now = true
      return
    }
    queue = [{ key, world, now: true }, ...queue.filter(j => !j.now && j.key !== key)]
    pump()
  }
  /** Prepare these worlds while the step is read; queued work for other worlds is dropped. */
  function prefetch(worlds: WorldDescription[]) {
    queue = queue.filter(j => j.now)
    for (const world of worlds) {
      const key = worldKey(world)
      if (cache.has(key) || slots.some(s => s.job?.key === key) || queue.some(j => j.key === key)) continue
      if (instant(world)) continue
      queue.push({ key, world, now: false })
    }
    pump()
  }
  function prefetchStep() {
    if (address && prefetchOn) prefetch(nearbyWorlds(address.world, address.step))
  }

  /** Worlds with the same surface share their drawing; only placement, sun, air and companions are rebuilt, at once. */
  const surfaces = new Map<string, string>()
  function surfaceOf(world: WorldDescription) {
    const key = worldKey(world)
    let surface = surfaces.get(key)
    if (surface === undefined) {
      const r = resolveWorld(world)
      surface = `${JSON.stringify(r.body)}|${r.style.look.storminess}`
      surfaces.set(key, surface)
      if (surfaces.size > 200) surfaces.delete(surfaces.keys().next().value!)
    }
    return surface
  }
  function instant(world: WorldDescription): Prepared | undefined {
    const key = worldKey(world)
    const hit = recall(key)
    if (hit) return hit
    const surface = surfaceOf(world)
    for (const p of [shown, ...cache.values()])
      if (p && surfaceOf(p.blueprint.world) === surface) {
        const prepared: Prepared = { ...p, blueprint: createBlueprint(world, { reuse: p.blueprint }) }
        remember(key, prepared)
        return prepared
      }
    return undefined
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
    if (body && !warmed.has(body)) {
      warmed.add(body)
      warmMorph(morpher, prepared.fields!, () => Boolean(morph))
    }
    dataStarted = first ? performance.now() : 0
    contextKey = ''
    renderCard()
    invalidate()
  }

  /* -------------------------------------------------------------- morph --- */
  const RETRACT_MS = 360,
    BLEND_MS = 620,
    REFINE_MS = 360,
    DRAW_MS = 520,
    POSE_MS = 640,
    XFADE_MS = 140,
    SETTLE_MS = 240
  type Companions = { moons: MorphMoon[]; rings: MorphRing[]; air: { scaleHeight: number; density: number } }
  type Morph = {
    start: number
    to: WorldDescription
    toKey: string
    /** What was on screen at the click: the lines that retract, the fields that blend, the pose and companions. */
    base?: Prepared
    baseProg: number
    fields?: Fields
    pose: Pose
    companions: Companions
    toPose: Pose
    /** The target's data, held here once it exists so the cache cannot drop it mid-morph. */
    full?: Prepared
    preview?: { fields: Fields; blueprint: BlueprintPreview }
    previewAt?: number
    fullAt?: number
    companionsAt?: number
    done?: number
    changed?: Set<LayerId>
    metric: Change
    lastFrame?: number
  }
  type Frame = {
    prepared?: Prepared
    pose: Pose
    /** Draw-in progress of the layers a choice changed; whole (traced) lines ignore it. */
    prog: number
    changed: (id: LayerId) => boolean
    finished: boolean
  }
  const companionsOf = (p: Prepared | undefined): Companions =>
    p
      ? { moons: p.blueprint.moons, rings: p.blueprint.rings, air: p.blueprint.air }
      : { moons: [], rings: [], air: { scaleHeight: 0, density: 0 } }
  function poseOf(world: WorldDescription): Pose {
    const r = resolveWorld(world)
    return { axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase }, sun: r.sunDirection }
  }
  /** Layers a change of world can touch, before the data says exactly. */
  function touched(from: WorldDescription | undefined, to: WorldDescription): Set<LayerId> {
    const all = new Set<LayerId>(layersFor(to).map(s => s.id as LayerId))
    if (!from || from.kind !== to.kind || from.seed !== to.seed || from.style !== to.style) return all
    const out = new Set<LayerId>()
    const keys = new Set([...Object.keys(from), ...Object.keys(to)])
    const map: Record<string, LayerId[]> = {
      plates: ['plates', 'terrain', 'climate', 'water', 'light'],
      seaLevel: ['plates', 'terrain', 'climate', 'water', 'light'],
      warmth: ['climate', 'water'],
      moisture: ['climate', 'water'],
      cloudCover: ['weather'],
      storms: ['weather'],
      airDensity: ['air'],
      moons: ['orbit'],
      moonSize: ['orbit'],
      rings: ['orbit'],
      bands: ['bands', 'flow'],
      contrast: ['bands'],
      turbulence: ['bands', 'flow'],
      stormCount: ['bands', 'flow', 'storms'],
    }
    for (const key of keys)
      if (JSON.stringify((from as Record<string, unknown>)[key]) !== JSON.stringify((to as Record<string, unknown>)[key]))
        for (const id of map[key] ?? []) out.add(id)
    return out
  }
  /** The reader chose another world: morph from whatever is on screen now. */
  function beginChange(world: WorldDescription) {
    const key = worldKey(world)
    const now = performance.now()
    const cached = cache.has(key)
    const ready = instant(world)
    const metric: Change = {
      change: describeChange(address?.world, world),
      prefetched: cached,
      instant: !cached && Boolean(ready),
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
    const current = morph ? morphFrame(now) : undefined
    const from: Prepared | undefined = current ? current.prepared : shown
    const fromFields = morph ? currentFields(now) : shown?.fields
    morph = {
      start: now,
      to: world,
      toKey: key,
      base: from,
      baseProg: current ? current.prog : 1,
      fields: fromFields,
      pose: current ? current.pose : pose(),
      companions: companionsOf(from),
      toPose: poseOf(world),
      metric,
    }
    if (ready) {
      morph.full = ready
      morph.fullAt = now
    }
    contextKey = ''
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
  /** The fields on screen now, frozen, to start the next morph from. */
  function currentFields(now: number): Fields | undefined {
    const M = morph!
    const target = targetFields(M, now)
    if (!M.fields) return target
    if (!target) return M.fields
    return snapshot(M.fields, target, blendT(M, now))
  }
  function targetData(M: Morph) {
    M.full ??= cache.get(M.toKey)
    M.preview ??= previews.get(M.toKey)
    return { full: M.full, preview: M.preview }
  }
  function targetFields(M: Morph, now: number): Fields | undefined {
    const { full, preview } = targetData(M)
    if (full?.fields) {
      if (preview && M.previewAt !== undefined && M.fullAt !== undefined && M.previewAt < M.fullAt) {
        const u = ease(clamp01((now - M.fullAt) / REFINE_MS))
        if (u < 1) return refiner.blend(preview.fields, full.fields, u, ALL_NEEDS) ?? full.fields
      }
      return full.fields
    }
    return preview?.fields
  }
  function blendT(M: Morph, now: number) {
    const at = Math.min(M.previewAt ?? Infinity, M.fullAt ?? Infinity)
    return at === Infinity ? 0 : out((now - Math.max(M.start, at)) / BLEND_MS)
  }
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t
  /** Morphs start fast and slow into place: a click shows on the very next frame. */
  const out = (x: number) => 1 - (1 - clamp01(x)) ** 3
  function needs(): Needs {
    const reached = (id: LayerId) => {
      const k = layers.indexOf(id)
      return k >= 0 && k <= Math.max(0, layers.indexOf(address!.step as LayerId))
    }
    const first = address!.step === 'seed'
    const sheets = mode() !== 'plate'
    const from = morph?.base?.blueprint.world
    return {
      coast: first || sheets || reached('terrain') || reached('water'),
      relief: first || sheets || reached('terrain'),
      climate: sheets || reached('climate'),
      bands: true,
      plates:
        (sheets || reached('plates')) &&
        Boolean(from && morph && from.seed === morph.to.seed && from.kind === morph.to.kind && from.style === morph.to.style),
    }
  }
  function morphFrame(now: number): Frame {
    const M = morph!
    const { full, preview } = targetData(M)
    if (full && M.fullAt === undefined) M.fullAt = now
    if (preview && M.previewAt === undefined) M.previewAt = now
    // Lines no blend can carry draw back from the click and draw in once the new data is here.
    const drawStart = full ? Math.max(M.start + RETRACT_MS * M.baseProg, M.fullAt!) : Infinity
    const second = now >= drawStart
    const base = second ? full : M.base
    const prog = second ? ease(clamp01((now - drawStart) / DRAW_MS)) : M.baseProg * (1 - clamp01((now - M.start) / RETRACT_MS))
    const fromWorld = M.base?.blueprint.world
    if (full && !M.changed) {
      M.changed = new Set(
        layersFor(M.to)
          .map(s => s.id as LayerId)
          .filter(id => !M.base || fingerprint(M.base, id) !== fingerprint(full, id)),
      )
    }
    const changed = M.changed ?? touched(fromWorld, M.to)
    // Numbers move from the click: the pose at once, companions and air as soon as the target's are known.
    const pose = blendPose(M.pose, M.toPose, out((now - M.start) / POSE_MS))
    const targetBlueprint = full?.blueprint ?? preview?.blueprint
    if (targetBlueprint && M.companionsAt === undefined) M.companionsAt = now
    const ce = targetBlueprint ? out((now - Math.max(M.start, M.companionsAt!)) / BLEND_MS) : 0
    const toCompanions = targetBlueprint ? companionsOf({ blueprint: targetBlueprint } as Prepared) : M.companions
    const moons = blendCompanions(M.companions.moons, toCompanions.moons, ce, MOON_KEYS)
    const rings = blendCompanions(M.companions.rings, toCompanions.rings, ce, RING_KEYS)
    const air = {
      scaleHeight: lerp(M.companions.air.scaleHeight || toCompanions.air.scaleHeight, toCompanions.air.scaleHeight, ce),
      density: lerp(M.companions.air.density || toCompanions.air.density, toCompanions.air.density, ce),
    }
    // Fields blend from the click toward the preview, then the full data.
    const target = targetFields(M, now)
    const e = blendT(M, now)
    let traced: TracedLines = {}
    const blended = M.fields && target ? morpher.blender.blend(M.fields, target, e, needs()) : undefined
    if (blended) traced = morpher.trace(blended, needs())
    const refined =
      !preview || M.previewAt === undefined || M.fullAt === undefined || M.previewAt >= M.fullAt || now - M.fullAt >= REFINE_MS
    const settled =
      Boolean(full) && (!blended || e >= 1) && refined && (!second || prog >= 1) && second && ce >= 1 && now - M.start >= POSE_MS
    if (settled && M.done === undefined) M.done = now
    const s = M.done === undefined ? 0 : clamp01((now - M.done) / SETTLE_MS)
    // Traced lines fade in over the lines they replace at the click, and out into the full art as they settle.
    const intro = clamp01((now - M.start) / XFADE_MS)
    const dress = (name: keyof TracedLines & string, lines: MorphLines | undefined, settledLines?: Lines, startLines?: Lines) => {
      if (!lines) return undefined
      if (intro < 1 && startLines) return { ...lines, twin: startLines, fade: intro }
      if (s > 0 && settledLines) return { ...lines, twin: settledLines, fade: 1 - s }
      void name
      return lines
    }
    let prepared: Prepared | undefined
    const source = base
    if (source) {
      const settledP = full,
        startP = M.base
      const lines = { ...source.lines }
      for (const name of ['coast', 'contours', 'bathymetry', 'isotherms', 'bandEdges', 'plates'] as const) {
        const l = dress(name, traced[name], settledP?.lines[name], startP?.lines[name])
        if (l) lines[name] = l
      }
      let hatches = source.hatches
      if (traced.hatches) {
        hatches = {}
        for (const [name, l] of Object.entries(traced.hatches))
          hatches[name] = dress('hatches', l, settledP?.hatches[name], startP?.hatches[name])!
      }
      const b = source.blueprint
      const fromB = M.base?.blueprint
      const toB = full?.blueprint
      const blueprint = { ...b, axis: { ...b.axis, ...pose.axis }, sun: pose.sun as Blueprint['sun'], moons, rings, air } as Blueprint
      // The legend's numbers count toward the new world's.
      if (blueprint.body === 'solid' && fromB?.body === 'solid' && toB?.body === 'solid') {
        blueprint.seaLevel = lerp(fromB.seaLevel, toB.seaLevel, e)
        blueprint.landShare = lerp(fromB.landShare, toB.landShare, e)
        blueprint.weather = {
          ...blueprint.weather,
          cloudCover: lerp(fromB.weather.cloudCover, toB.weather.cloudCover, e),
          storminess: lerp(fromB.weather.storminess, toB.weather.storminess, e),
        }
      }
      prepared = { ...source, blueprint, lines, hatches }
    }
    return { prepared, pose, prog, changed: id => changed.has(id), finished: s >= 1 }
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
    if (!address || worldKey(world) === worldKey(address.world)) return
    beginChange(world)
    const kindChanged = world.kind !== address.world.kind
    address = { ...address, world }
    history.replaceState(null, '', url(address))
    if (kindChanged) {
      steps = stepsFor(world)
      layers = layersFor(world).map(s => s.id as LayerId)
    }
    maybePrepare()
    renderCard()
    renderRail()
    prefetchStep()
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
    prefetchStep()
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
      if ('count' in choice) {
        card.append(countControl(choice.count, choice.label, choice.noun, world))
        continue
      }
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
          step.id === 'seed' ? 'Next' : next.id === 'reveal' ? 'Roll up the planet' : `Next: ${next.short}`,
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
  /** A whole-number choice: step it, type it, or go back to the seed's own count. */
  function countControl(key: CountKey, labelText: string, noun: string, world: WorldDescription) {
    const { value, seeded } = countOf(world, key)
    const [min, max] = countRange(key)
    const id = `wz-count-${key}`
    const input = el('input', { type: 'number', min, max, step: 1, value, id, 'aria-label': labelText })
    input.onchange = () => {
      const n = Number(input.value)
      if (Number.isFinite(n)) setWorld(withCount(world, key, n))
    }
    const less = button('', 'minus', () => setWorld(withCount(world, key, value - 1)), { title: `Fewer ${noun}`, class: 'wz-step' })
    const more = button('', 'plus', () => setWorld(withCount(world, key, value + 1)), { title: `More ${noun}`, class: 'wz-step' })
    less.disabled = value <= min
    more.disabled = value >= max
    const note =
      value === seeded
        ? el('p', { class: 'wz-note', text: `The seed's own count (${min} to ${max} possible).` })
        : el(
            'p',
            { class: 'wz-note' },
            `The seed gives ${seeded}. `,
            button(`Use ${seeded}`, undefined, () => setWorld(withCount(world, key, seeded)), { class: 'wz-link' }),
          )
    return el(
      'div',
      { class: 'wz-choice' },
      el('label', { for: id, text: labelText }),
      el('div', { class: 'wz-count' }, less, input, more),
      note,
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
    const drawn = current?.prepared ?? shown
    if (address?.step !== 'orbit' || !drawn) return base.r
    const b = drawn.blueprint
    const outer = Math.max(1.15, ...b.moons.map(m => m.orbit + m.radius * 2), ...b.rings.map(r => r.outer))
    const half = base.phone ? g.free.w / 2 - 14 : Math.min(base.cx - g.free.x, base.legendX - base.cx) - 24
    return Math.min(base.r, half / outer)
  }
  function pose(): Pose {
    if (current) return current.pose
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
  /** This frame's morph state, while a choice is changing the world. */
  let current: Frame | undefined
  function frame(now: number) {
    raf = 0
    if (!isOpen || !address) return
    const started = performance.now()
    now = started
    current = morph ? morphFrame(now) : undefined
    if (morph && current) {
      const M = morph
      M.metric.firstFrameMs ??= started - M.start
      if (M.lastFrame !== undefined) M.metric.frameMs.push(started - M.lastFrame)
      M.lastFrame = started
      if (current.finished) {
        // Settled: the full drawing takes over exactly as the morph left it.
        const full = M.full!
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
    // A new view (plate or sheets) fades up from a third, never from nothing.
    const fade = still() ? 1 : 0.35 + 0.65 * ease(clamp01((now - viewStarted) / 380))
    if (m === 'plate') animating = drawPlate(now, g, dpr, fade)
    else if (m === 'sheets') animating = drawSheets(now, g, fade)
    else {
      const started = performance.now()
      animating = drawReveal(now, g)
      if (reveal && animating) metrics.curlDraw.push(performance.now() - started)
    }
    if (fade < 1 || morph) animating = true
    if (metrics.firstGraticule === undefined) metrics.firstGraticule = performance.now() - metrics.opened
    if (morph) morph.metric.drawMs.push(performance.now() - started)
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
    // A first drawing draws in; a new world arrives through a morph instead.
    const refresh = still() || !dataStarted ? 1 : ease(clamp01((now - dataStarted) / 500))
    const focusProgress = Math.min(drawIn, Math.max(refresh, drawIn < 1 ? 0 : 1))
    const t = still() ? 0 : now / 1000
    const options = {
      layers,
      active,
      progress: (k: number) =>
        layers[k] !== 'seed' && current?.changed(layers[k])
          ? Math.min(current.prog, k === active ? focusProgress : 1)
          : k === active
            ? focusProgress
            : 1,
      ghost: current?.changed('seed') ? current.prog : undefined,
      t,
      alpha: fade,
      section: !g.phone || g.H > 560,
    }
    const drawn = current ? current.prepared : shown
    if (current) {
      // While the world changes, everything is drawn afresh each frame.
      contextKey = ''
      drawGlobe(ctx, drawn, map, { ...options, part: 'context' })
      drawAxis(ctx, map, fade, base.phone ? g.W - 12 : base.legendX - 24)
      drawPlateText(ctx, map, base, g, active, fade, drawn)
      drawGlobe(ctx, drawn, map, { ...options, part: 'focus' })
      return true
    }
    const key = [shownKey, address!.step, g.W, g.H, radius.toFixed(2), dpr, fade.toFixed(3)].join()
    if (key !== contextKey) {
      contextKey = key
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      cctx.clearRect(0, 0, g.W, g.H)
      drawGlobe(cctx, shown, map, { ...options, part: 'context' })
      drawAxis(cctx, map, fade, base.phone ? g.W - 12 : base.legendX - 24)
      drawPlateText(cctx, map, base, g, active, fade, shown)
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
    drawn: Prepared | undefined,
  ) {
    const world = address!.world
    if (base.phone) {
      // One callout: the active layer, labelled across the top.
      const id = layers[active]
      const numbers = layerNumbers(id, drawn, world)
      const y = g.free.y + 18
      badge(c, 22, y, active + 1, ACC, alpha)
      label(c, LONG_TITLES[id].toUpperCase(), 36, y, ACC, alpha, 'left', '600 11px ui-monospace, "SF Mono", Menlo, monospace')
      label(c, numbers.join(' · '), 36, y + 17, INK, alpha * 0.72, 'left', '10px ui-monospace, "SF Mono", Menlo, monospace')
      const [leader] = placeLeaders([{ index: active, id, y: y + 30, x: Math.min(g.W - 30, base.cx) }], drawn, map, 0)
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
    const leaders = placeLeaders(rows.filter(r => r.index <= active).reverse(), drawn, map, base.legendX)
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
      layerNumbers(row.id, drawn, world).forEach((line, j) =>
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
    const numbers = layerNumbers(id, current?.prepared ?? shown, address!.world)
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
      drawSheetLayer(ctx, id, current?.prepared ?? shown, m, {
        c: INK,
        a: a * 0.95,
        prog: current?.changed(id) ? current.prog : 1,
        t,
        focus: true,
        age: 0,
        sheet: true,
      })
      sheetLabel(ctx, m, k, id, g, a)
    })
    if ((layers.some(id => id === 'weather' || id === 'flow') && !still()) || current) animating = true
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
    const dataReady = !morph && shownKey === worldKey(address.world)
    if (!dataReady) {
      // The data is still coming: hold the stack (or the graticule) until it is here.
      reveal.start = now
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
