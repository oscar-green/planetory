import './style.css'
import './docsLink.js'
import {
  appliesTo,
  changeKind,
  COLOR_FIELDS,
  MAX_RING_BANDS,
  newWorld,
  NUMBER_FIELDS,
  parseWorld,
  resolveWorld,
  RING_LIMITS,
  WORLD_KINDS,
  worldFromJson,
  worldKind,
  worldToJson,
  type ColorKey,
  type KindId,
  type NumberField,
  type NumberKey,
  type ResolvedWorld,
  type WorldDescription,
} from 'planetory'
import { LOOK_PARAMETERS, PLANET_FEATURES, type PlanetFeature, type PlanetGrade } from './dev.js'
import { icon, type IconName } from './icons.js'
import { identityOrientation, turnOrientation } from './orientation.js'
import { changeSolar, seekSun, solarLimits } from './solar.js'
import {
  copySettings,
  defaults,
  FRAMINGS,
  frameQuery,
  preparationKey,
  QUALITIES,
  readSettings,
  settingsQuery,
  shownWorld,
  type Framing,
  type Settings,
} from './settings.js'
import type { FrameMessage } from './frame.js'
import { randomSeed, readWizard, wizardQuery } from './wizard/steps.js'
import { createWizard } from './wizard/wizard.js'
import { REVISION } from 'three'
import { version } from '../../package.json'

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing ${id}`)
  return node as T
}
/** A small element builder: attributes, then children. */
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
function button(label: string, iconName: IconName | undefined, action: () => void, props: Record<string, string | boolean> = {}) {
  const b = el(
    'button',
    { type: 'button', ...props },
    iconName ? icon(iconName) : undefined,
    label ? el('span', { text: label }) : undefined,
  )
  if (!label) b.setAttribute('aria-label', String(props.title ?? ''))
  b.onclick = action
  return b
}

type Preview = {
  element: HTMLIFrameElement
  /** What the frame shows; empty when it shows a world that is no longer wanted. */
  key: string
  /** The frame's address: a world change that keeps it rebuilds inside the frame. */
  query: string
  /** The in-place build on screen, and the one being prepared. */
  build: number
  next?: { key: string; build: number }
  prepared: boolean
  /** The first revision whose drawing may replace the visible frame. */
  presentFrom?: number
  grade?: PlanetGrade
  disc?: { radius: number; zoom: number }
}
let visible: Preview | undefined, preparing: Preview | undefined
let revision = 0,
  builds = 0,
  sentState = ''
let state: Settings = readSettings(location.search),
  ready = false,
  disc: { radius: number; zoom: number } | undefined,
  resolved: ResolvedWorld = resolveWorld(state.world),
  gradeDefaults: Record<string, number> = {},
  waitingControl: HTMLElement | undefined,
  buildTimer = 0,
  urlTimer = 0
const controls = element('controls'),
  rail = element('rail'),
  transport = element('transport'),
  find = element<HTMLInputElement>('find'),
  status = element('status'),
  stage = element('frames')
/** The open tab of the panel, and the search that replaces it with matches from every tab. */
let subject = 'world',
  query = ''
const startupProblem = (readSettings(location.search) as { problem?: string }).problem

function persist() {
  clearTimeout(urlTimer)
  urlTimer = window.setTimeout(() => {
    // The wizard owns the address while it is open.
    if (wizard.open) return
    const q = settingsQuery(state)
    history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}`)
  }, 120)
}

function send(target?: Preview) {
  const message: Omit<FrameMessage, 'present' | 'build'> = {
    source: 'planet-viewer-controls',
    world: state.world,
    view: state.view,
    orientation: state.orientation,
    zoom: state.zoom,
    time: state.time,
    solar: state.solar,
    revision,
  }
  const text = JSON.stringify({ ...message, revision: 0 })
  if (text !== sentState) {
    sentState = text
    message.revision = ++revision
  }
  for (const preview of target ? [target] : [visible, preparing])
    preview?.element.contentWindow?.postMessage(
      { ...message, present: preview === preparing && preview.prepared, build: preview.next?.build ?? preview.build },
      location.origin,
    )
}
function dispose(preview?: Preview) {
  // Synchronous cleanup before detaching: an iframe removal need not fire pagehide.
  preview?.element.contentWindow?.dispatchEvent(new Event('planet-viewer-dispose'))
  preview?.element.remove()
}
/** Cancel the old build before its ready continuation can draw. */
function cancel() {
  dispose(preparing)
  preparing = undefined
  if (visible?.next) {
    visible.element.contentWindow?.dispatchEvent(new CustomEvent('planet-viewer-cancel-build', { detail: visible.next.build }))
    visible.next = undefined
  }
}
function showPreparing(value: boolean) {
  document.body.dataset.preparing = String(value)
  element('preparing').hidden = !value
  if (!value) {
    waitingControl?.classList.remove('waiting')
    waitingControl = undefined
  }
}
/** The key being prepared, or else the one on screen. */
const wantedKey = () => preparing?.key ?? visible?.next?.key ?? visible?.key
function rebuild() {
  const key = preparationKey(state)
  if (key === (preparing?.key ?? visible?.next?.key)) {
    send()
    return
  }
  cancel()
  if (key === visible?.key) {
    showPreparing(false)
    send()
    return
  }
  showPreparing(true)
  document.body.dataset.build = String(Number(document.body.dataset.build ?? 0) + 1)
  const query = frameQuery(state)
  if (visible?.query === query) {
    // Only the world differs: the visible frame prepares it on its own renderer, keeping the old planet up meanwhile.
    visible.next = { key, build: ++builds }
    send()
    return
  }
  // Construction settings differ: a new frame prepares behind the visible one.
  if (!visible) document.body.dataset.ready = 'false'
  const next = document.createElement('iframe')
  next.title = 'Preparing planet renderer'
  next.style.opacity = '0'
  next.src = `/lab/planet-viewer-frame.html?${query}`
  preparing = { element: next, key, query, build: 0, prepared: false }
  stage.append(next)
}

/** Edits that need preparing wait this long after the last input, so a moving slider does not start a build per event. */
const BUILD_WAIT = 120
/** Apply an edit: live edits go straight to the frame; others prepare after a short pause. */
function changed(source?: HTMLElement) {
  persist()
  resolved = resolveWorld(state.world)
  showWorldName()
  showChanges()
  const key = preparationKey(state)
  if (key !== wantedKey()) {
    clearTimeout(buildTimer)
    // Cancel immediately, including while a slider is still moving: stale work cannot win a swap.
    cancel()
    showPreparing(true)
    if (source && source !== waitingControl) {
      waitingControl?.classList.remove('waiting')
      waitingControl = source
      source.classList.add('waiting')
    }
    buildTimer = window.setTimeout(rebuild, BUILD_WAIT)
  }
  send()
}
function setWorld(world: WorldDescription, source?: HTMLElement, render = false) {
  state.world = world
  changed(source)
  if (render) renderControls()
}
function edit(update: (world: Record<string, unknown>) => void, source?: HTMLElement, render = false) {
  const world = structuredClone(state.world) as Record<string, unknown>
  update(world)
  if (world.colors && !Object.keys(world.colors).length) delete world.colors
  if (Array.isArray(world.rings) && !world.rings.length) delete world.rings
  setWorld(world as WorldDescription, source, render)
}
function showWorldName() {
  const kind = worldKind(state.world.kind)!
  const style = kind.styles.find(s => s.id === state.world.style) ?? kind.styles[0]
  element('world-name').textContent = `${kind.label}${kind.styles.length > 1 ? ` · ${style.label}` : ''} · seed ${state.world.seed}`
}

/* ------------------------------------------------------------ controls --- */

const SPEED_DEFAULT = defaults().speed
/** Two significant figures: 0.13, 1.3, 13, 130, 1300. */
const roundSpeed = (speed: number) => Number(speed.toPrecision(2))
/** Clock seconds as h:mm:ss. */
const clockText = (seconds: number) => {
  const s = Math.floor(seconds)
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * One tab of the panel: everything about one part of the planet. Its world
 * fields, its colours and the renderer features that draw it sit together.
 */
type Subject = Readonly<{
  id: string
  title: string
  icon: IconName
  numbers: readonly NumberKey[]
  colours: readonly ColorKey[]
  features: readonly PlanetFeature[]
  /** Multipliers shown without their feature's switch. */
  parameters?: readonly string[]
}>
const MOONS: Subject = {
  id: 'moons',
  title: 'Moons',
  icon: 'moons',
  numbers: ['moons', 'moonSize', 'moonDistance'],
  colours: ['moons'],
  features: [],
}
const SOLID_SUBJECTS: readonly Subject[] = [
  { id: 'world', title: 'World', icon: 'world', numbers: ['spin', 'axisTilt'], colours: [], features: [] },
  { id: 'climate', title: 'Climate', icon: 'climate', numbers: ['warmth', 'moisture', 'ice'], colours: ['snow'], features: [] },
  {
    id: 'land',
    title: 'Land',
    icon: 'land',
    numbers: ['plates', 'desert', 'vegetation'],
    colours: ['desert', 'tundra', 'rock', 'grass', 'forest', 'jungle'],
    features: ['erosion', 'crags', 'rivers', 'shadows'],
  },
  { id: 'sea', title: 'Sea', icon: 'sea', numbers: ['seaLevel'], colours: ['ocean', 'shallows', 'tar'], features: ['ocean', 'orbitsea'] },
  {
    id: 'sky',
    title: 'Sky',
    icon: 'sky',
    numbers: ['cloudCover', 'windSpeed', 'weatherChange', 'storms', 'airDensity', 'dust'],
    colours: ['air', 'clouds'],
    features: ['air', 'limbfix', 'weather', 'cloudlight', 'billows'],
  },
  {
    id: 'night',
    title: 'Night',
    icon: 'night',
    numbers: ['aurora', 'auroraSpread', 'auroraWidth', 'auroraMotion', 'cityLights', 'cityClustering', 'lava', 'lightning', 'shallowGlow'],
    colours: ['aurora', 'auroraTop', 'cities', 'lava'],
    features: ['night'],
  },
  MOONS,
  {
    id: 'light',
    title: 'Light',
    icon: 'light',
    numbers: ['sunAzimuth', 'sunElevation', 'ambient'],
    colours: ['sun'],
    features: ['lookdev'],
  },
]
const GAS_SUBJECTS: readonly Subject[] = [
  { id: 'world', title: 'World', icon: 'world', numbers: ['spin', 'axisTilt'], colours: [], features: [] },
  {
    id: 'bands',
    title: 'Bands',
    icon: 'giant',
    numbers: ['bands', 'turbulence', 'contrast', 'stormCount', 'streaks', 'haze', 'glow'],
    colours: ['band1', 'band2', 'band3', 'band4', 'storm'],
    features: ['gassim', 'gasflow', 'night'],
  },
  { id: 'sky', title: 'Sky', icon: 'sky', numbers: ['airDensity'], colours: [], features: [] },
  MOONS,
  {
    id: 'light',
    title: 'Light',
    icon: 'light',
    numbers: ['sunAzimuth', 'sunElevation', 'ambient'],
    colours: ['sun'],
    features: [],
    parameters: ['exposure'],
  },
]
const STAR_SUBJECTS: readonly Subject[] = [
  SOLID_SUBJECTS[0],
  { id: 'star', title: 'Star', icon: 'star', numbers: ['intensity', 'corona', 'rays'], colours: ['star'], features: [] },
]
const subjects = () => ({ solid: SOLID_SUBJECTS, gas: GAS_SUBJECTS, star: STAR_SUBJECTS })[worldKind(state.world.kind)!.body]
const subjectParameters = (s: Subject) =>
  LOOK_PARAMETERS.filter(p => (s.features as readonly string[]).includes(p.feature) || s.parameters?.includes(p.id))

/** How many of a subject's settings differ from the kind's own. */
function changes(s: Subject) {
  const world = state.world
  return (
    s.numbers.filter(key => world[key] !== undefined).length +
    s.colours.filter(key => world.colors?.[key] !== undefined).length +
    s.features.filter(feature => state.off.includes(feature)).length +
    subjectParameters(s).filter(p => state.parameters[p.id] !== undefined).length +
    (s.id === 'sea' && world.liquid ? 1 : 0) +
    (s.id === 'moons' && world.rings?.length ? 1 : 0)
  )
}
function resetSubject(s: Subject) {
  state.off = state.off.filter(feature => !s.features.includes(feature))
  for (const p of subjectParameters(s)) delete state.parameters[p.id]
  edit(
    world => {
      for (const key of s.numbers) delete world[key]
      for (const key of s.colours) delete (world.colors as Record<string, string> | undefined)?.[key]
      if (s.id === 'sea') delete world.liquid
      if (s.id === 'moons') delete world.rings
    },
    undefined,
    true,
  )
}
/** The changed count beside each subject's title, on its reset chip. */
function showChanges() {
  for (const s of subjects()) {
    const count = changes(s)
    for (const node of document.querySelectorAll<HTMLElement>(`[data-changes="${s.id}"]`)) {
      node.hidden = count === 0
      node.querySelector('span')!.textContent = `${count} changed`
      node.setAttribute('aria-label', `Reset ${s.title.toLowerCase()}: ${count} changed`)
    }
  }
}

/**
 * A small (i) at the right of a row, heading or card: its text shows while the
 * pointer is on the icon, while it has focus, or after a click (a tap on a phone).
 */
function info(id: string, about: string, ...text: (Node | string)[]) {
  const note = el('span', { class: 'info-text', id, role: 'tooltip' }, ...text)
  const mark = button('', 'info', () => holder.classList.toggle('open'), { class: 'info-button', title: `About ${about.toLowerCase()}` })
  mark.removeAttribute('title')
  mark.setAttribute('aria-describedby', id)
  const holder = el('span', { class: 'info' }, mark, note)
  return holder
}
window.addEventListener('pointerdown', event => {
  for (const open of document.querySelectorAll('.info.open')) if (!open.contains(event.target as Node)) open.classList.remove('open')
})
const slug = (text: string) => text.toLowerCase().replaceAll(' ', '-')
function subheading(text: string, note?: string) {
  return el('h3', {}, text, note ? info(`about-${slug(text)}`, text, note) : undefined)
}
const format = (value: number, step: number) => (step >= 1 ? String(Math.round(value)) : value.toFixed(2).replace(/\.?0+$/, ''))
const findText = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ').toLowerCase()

/** Where a range's thumb stands, for the fill drawn from the default to it. */
function syncRange(input: HTMLInputElement) {
  const min = Number(input.min),
    max = Number(input.max)
  input.parentElement?.style.setProperty('--pos', String((Number(input.value) - min) / (max - min || 1)))
}
/** A range on a thin track, with the default marked. */
function range(options: {
  id: string
  min: number
  max: number
  step: number
  value: number
  defaultValue: number
  label?: string
  help?: string
}) {
  const input = el('input', {
    type: 'range',
    id: options.id,
    min: options.min,
    max: options.max,
    step: options.step,
    value: options.value,
    'aria-label': options.label,
    'aria-describedby': options.help,
  })
  const track = el('div', { class: 'track' }, el('span', { class: 'fill' }), el('span', { class: 'default-mark' }), input)
  track.style.setProperty('--def', String((options.defaultValue - options.min) / (options.max - options.min)))
  syncRange(input)
  input.addEventListener('input', () => syncRange(input))
  return { track, input }
}

/** A one-line range: label, track, value, a reset and, where there is something to say, an (i). */
function slider(options: {
  id: string
  label: string
  help?: string
  min: number
  max: number
  step: number
  value: number
  defaultValue: number
  modified: boolean
  unit?: string
  /** Label above the track, for narrow columns. */
  stacked?: boolean
  /** Shows a value; defaults to the number and its unit. */
  display?: (value: number) => string
  onInput: (value: number, row: HTMLElement) => void
  onReset: (row: HTMLElement) => void
}) {
  const show = options.display ?? ((value: number) => `${format(value, options.step)}${options.unit ?? ''}`)
  const row = el('div', {
    class: `control slider${options.stacked ? ' stacked' : ''}${options.modified ? ' modified' : ''}`,
    'data-find': findText(options.label, options.help),
  })
  const { track, input } = range({ ...options, label: undefined, help: options.help ? `${options.id}-help` : undefined })
  const output = el('output', { for: options.id, text: show(options.value) })
  input.addEventListener('input', () => {
    const value = Number(input.value)
    output.textContent = show(value)
    row.classList.add('modified')
    options.onInput(value, row)
  })
  row.append(
    el('label', { for: options.id, text: options.label }),
    track,
    output,
    button('', 'reset', () => options.onReset(row), {
      title: `Reset ${options.label.toLowerCase()} to ${show(options.defaultValue)}`,
      class: 'reset',
    }),
  )
  if (options.help)
    row.append(info(`${options.id}-help`, options.label, options.help, ' ', el('span', { text: `Default ${show(options.defaultValue)}.` })))
  return row
}
/** A colour chip: the swatch opens the picker. */
function colourRow(options: {
  id: string
  label: string
  value: string
  modified: boolean
  onInput: (hex: string, row: HTMLElement) => void
  onReset: (row: HTMLElement) => void
}) {
  const row = el('div', {
    class: `control colour${options.modified ? ' modified' : ''}`,
    title: options.value,
    'data-find': findText(options.label, 'colour'),
  })
  const input = el('input', { type: 'color', id: options.id, value: options.value })
  input.oninput = () => {
    row.title = input.value
    row.classList.add('modified')
    options.onInput(input.value, row)
  }
  row.append(
    input,
    el('label', { for: options.id, text: options.label }),
    button('', 'reset', () => options.onReset(row), { title: `Reset ${options.label.toLowerCase()} colour`, class: 'reset' }),
  )
  return row
}
function segmented<T extends string>(
  label: string,
  values: readonly { id: T; label: string; icon?: IconName; title?: string }[],
  value: T,
  action: (value: T, source: HTMLElement) => void,
) {
  const group = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label })
  for (const v of values) {
    const b = button(v.label, v.icon, () => action(v.id, b), {
      role: 'radio',
      'aria-checked': String(v.id === value),
      id: `${label.toLowerCase().replaceAll(' ', '-')}-${v.id}`,
      ...(v.title ? { title: v.title } : {}),
    })
    if (v.id === value) b.classList.add('selected')
    group.append(b)
  }
  return group
}

function numberControl(field: NumberField) {
  const key = field.key as NumberKey
  const value = state.world[key],
    fallback = resolved.defaults[key]
  return slider({
    id: `field-${key}`,
    label: field.label,
    help: field.help,
    min: field.min,
    max: field.max,
    step: field.step,
    value: value ?? fallback,
    defaultValue: fallback,
    modified: value !== undefined,
    unit: field.unit,
    onInput: (n, row) => edit(world => (world[key] = n), row),
    onReset: row => edit(world => delete world[key], row, true),
  })
}
function colourControl(key: ColorKey, label?: string) {
  const field = COLOR_FIELDS.find(f => f.key === key)!
  const value = state.world.colors?.[key]
  return colourRow({
    id: `colour-${key}`,
    label: label ?? field.label,
    value: value ?? resolved.defaults.colors[key],
    modified: value !== undefined,
    onInput: (hex, row) =>
      edit(world => {
        world.colors = { ...(world.colors as object), [key]: hex }
      }, row),
    onReset: row =>
      edit(
        world => {
          if (world.colors) delete (world.colors as Record<string, string>)[key]
        },
        row,
        true,
      ),
  })
}
/** A multiplier of one of the style's own values; 1× leaves it unchanged. */
function parameterControl(p: (typeof LOOK_PARAMETERS)[number]) {
  const base = gradeDefaults[p.id]
  return slider({
    id: `parameter-${p.id}`,
    label: p.label,
    help: base === undefined ? undefined : `Style value ${base}.`,
    min: p.min,
    max: p.max,
    step: 0.05,
    value: state.parameters[p.id] ?? 1,
    defaultValue: 1,
    modified: state.parameters[p.id] !== undefined,
    unit: '×',
    stacked: true,
    onInput: (value, row) => {
      if (value === 1) delete state.parameters[p.id]
      else state.parameters[p.id] = value
      changed(row)
    },
    onReset: row => {
      delete state.parameters[p.id]
      changed(row)
      renderControls()
    },
  })
}
/** A renderer feature: its switch, what it draws and its multipliers. */
function featureCard(id: PlanetFeature) {
  const feature = PLANET_FEATURES.find(f => f.id === id)!
  const check = el('input', { type: 'checkbox', id: `feature-${id}`, class: 'switch' })
  check.checked = !state.off.includes(id)
  const card = el(
    'div',
    { class: `card feature${check.checked ? '' : ' off'}`, 'data-find': findText(feature.label, feature.description) },
    el(
      'div',
      { class: 'card-head' },
      check,
      el('label', { for: check.id, text: feature.label }),
      info(`feature-${id}-help`, feature.label, feature.description),
    ),
  )
  const list = LOOK_PARAMETERS.filter(p => p.feature === id)
  if (list.length) card.append(el('div', { class: 'pair' }, ...list.map(parameterControl)))
  check.onchange = () => {
    state.off = check.checked ? state.off.filter(f => f !== id) : [...state.off, id]
    card.classList.toggle('off', !check.checked)
    changed(card)
  }
  return card
}

const numberRows = (keys: readonly NumberKey[]) =>
  keys
    .map(key => NUMBER_FIELDS.find(f => f.key === key) as NumberField)
    .filter(field => appliesTo(field, state.world.kind))
    .map(numberControl)
function colourChips(keys: readonly ColorKey[]) {
  const fields = keys.map(key => COLOR_FIELDS.find(f => f.key === key)!).filter(field => appliesTo(field, state.world.kind))
  return fields.length ? [subheading('Colours'), el('div', { class: 'colour-grid' }, ...fields.map(f => colourControl(f.key)))] : []
}
function detail(s: Subject) {
  const loose = LOOK_PARAMETERS.filter(p => s.parameters?.includes(p.id))
  if (!s.features.length && !loose.length) return []
  return [
    subheading('Detail', 'Lab-only switches and multipliers; 1× is the style’s own value.'),
    ...s.features.map(featureCard),
    ...(loose.length ? [el('div', { class: 'card' }, el('div', { class: 'pair' }, ...loose.map(parameterControl)))] : []),
  ]
}

function worldControls(s: Subject) {
  const kind = worldKind(state.world.kind)!
  const kinds = el('div', {
    class: 'kinds',
    role: 'radiogroup',
    'aria-label': 'Kind of world',
    'data-find': findText('kind of world', ...WORLD_KINDS.map(k => k.label)),
  })
  for (const k of WORLD_KINDS) {
    const b = button(
      k.label,
      k.id as IconName,
      () => {
        if (k.id === state.world.kind) return
        setWorld(changeKind(state.world, k.id as KindId), b, true)
      },
      {
        role: 'radio',
        'aria-checked': String(k.id === kind.id),
        id: `kind-${k.id}`,
        class: k.id === kind.id ? 'kind selected' : 'kind',
      },
    )
    kinds.append(b)
  }
  const seedInput = el('input', {
    type: 'number',
    id: 'seed',
    min: 0,
    max: 4294967295,
    step: 1,
    value: state.world.seed,
    'aria-label': 'Seed',
  })
  seedInput.onchange = () => edit(w => (w.seed = Number(seedInput.value) >>> 0), seedInput.parentElement!, true)
  const seedRow = el(
    'div',
    { class: 'seed-row', 'data-find': 'seed random' },
    el('label', { for: 'seed', text: 'Seed' }),
    seedInput,
    button('Random', 'dice', () => edit(w => (w.seed = crypto.getRandomValues(new Uint32Array(1))[0]), seedRow, true), {
      id: 'random-seed',
      title: 'Random seed',
    }),
  )
  const switches = el(
    'div',
    { class: 'row', 'data-find': 'all on all off features switches' },
    button(
      'All on',
      'on',
      () => {
        state.off = []
        changed(switches)
        renderControls()
      },
      { id: 'all-on' },
    ),
    button(
      'All off',
      'off',
      () => {
        state.off = PLANET_FEATURES.map(f => f.id)
        changed(switches)
        renderControls()
      },
      { id: 'all-off' },
    ),
  )
  return [
    kinds,
    el('p', { class: 'help kind-help', text: kind.description }),
    seedRow,
    ...(kind.body === 'star'
      ? [
          subheading('Star style'),
          segmented('Star style', kind.styles, state.world.style ?? kind.styles[0].id, (style, source) => {
            setWorld(parseWorld({ ...state.world, style, colors: undefined }), source, true)
          }),
        ]
      : []),
    subheading('Rotation'),
    ...numberRows(s.numbers),
    ...(kind.body === 'star' ? [] : [subheading('Renderer', 'Every subject’s Detail switches at once.'), switches]),
    ...s.features.map(featureCard),
  ]
}
function seaControls(s: Subject) {
  const basins = el(
    'div',
    { class: 'control toggle-row', 'data-find': 'basins hold liquid water tar' },
    el('span', { text: 'Basins hold' }),
    segmented(
      'Liquid',
      [
        { id: 'water', label: 'Water' },
        { id: 'tar', label: 'Tar' },
      ],
      state.world.liquid ?? resolved.style.look.liquid,
      (liquid, source) =>
        edit(
          w => {
            if (liquid === resolveWorld({ ...state.world, liquid: undefined }).style.look.liquid) delete w.liquid
            else w.liquid = liquid
          },
          source,
          true,
        ),
    ),
  )
  return [basins, ...numberRows(s.numbers), ...colourChips(s.colours), ...detail(s)]
}
function moonControls() {
  const moonCount = state.world.moons ?? resolved.defaults.moons
  const nodes: HTMLElement[] = [
    el(
      'div',
      { class: 'control toggle-row', 'data-find': 'number of moons' },
      el('span', { text: 'Moons' }),
      segmented(
        'Number of moons',
        [0, 1, 2, 3, 4].map(n => ({ id: String(n), label: String(n) })),
        String(moonCount),
        (n, source) => edit(w => (Number(n) === resolved.defaults.moons ? delete w.moons : (w.moons = Number(n))), source, true),
      ),
      info('about-moons', 'Moons', 'Sizes and orbits follow the seed; the sliders multiply them. Every moon casts a shadow.'),
    ),
    numberControl(NUMBER_FIELDS.find(f => f.key === 'moonSize')!),
    numberControl(NUMBER_FIELDS.find(f => f.key === 'moonDistance')!),
    ...colourChips(['moons']),
    subheading('Rings', 'Edges are in planet radii. Rings lie in the equator and tilt with the axis.'),
  ]
  const rings = state.world.rings ?? []
  rings.forEach((band, index) => {
    const card = el('div', { class: 'card ring-card', 'data-find': `rings band ${index + 1}` })
    const setBand = (patch: Partial<typeof band>, source: HTMLElement, render = false) =>
      edit(
        w => {
          const list = w.rings as (typeof band)[]
          list[index] = { ...list[index], ...patch }
          if (list[index].outer <= list[index].inner) list[index].outer = Math.min(RING_LIMITS.outer[1], list[index].inner + 0.05)
        },
        source,
        render,
      )
    card.append(
      el(
        'div',
        { class: 'ring-head' },
        icon('ring'),
        el('strong', { text: `Band ${index + 1}` }),
        button('', 'remove', () => edit(w => (w.rings as unknown[]).splice(index, 1), undefined, true), {
          title: `Remove band ${index + 1}`,
          class: 'reset',
        }),
      ),
    )
    for (const [key, label] of [
      ['inner', 'Inner edge'],
      ['outer', 'Outer edge'],
      ['opacity', 'Opacity'],
    ] as const)
      card.append(
        slider({
          id: `ring-${index}-${key}`,
          label,
          min: RING_LIMITS[key][0],
          max: RING_LIMITS[key][1],
          step: 0.01,
          value: band[key],
          defaultValue: band[key],
          modified: false,
          unit: key === 'opacity' ? '' : ' R',
          onInput: (value, row) => setBand({ [key]: value }, row),
          onReset: row => setBand({}, row, true),
        }),
      )
    card.append(
      el(
        'div',
        { class: 'colour-grid' },
        colourRow({
          id: `ring-${index}-color`,
          label: 'Colour',
          value: band.color,
          modified: false,
          onInput: (hex, row) => setBand({ color: hex }, row),
          onReset: row => setBand({ color: '#c8b89a' }, row, true),
        }),
      ),
    )
    nodes.push(card)
  })
  if (rings.length < MAX_RING_BANDS)
    nodes.push(
      button(
        rings.length ? 'Add a band' : 'Add a ring',
        'plus',
        () => {
          const last = rings[rings.length - 1]
          const inner = last ? Math.min(3.8, last.outer + 0.12) : 1.35
          edit(
            w => {
              w.rings = [
                ...rings,
                {
                  inner,
                  outer: Math.min(RING_LIMITS.outer[1], inner + (last ? 0.35 : 0.75)),
                  opacity: last ? 0.45 : 0.7,
                  color: last ? '#a9a2a0' : '#c8b89a',
                },
              ]
            },
            undefined,
            true,
          )
        },
        { id: 'add-ring', class: 'wide', 'data-find': 'rings add a ring band' },
      ),
    )
  return nodes
}

/** Sliders under a heading with their colours beside them. */
function lightGroup(title: string, numbers: readonly NumberKey[], colours: readonly ColorKey[]) {
  const rows = numberRows(numbers)
  const chips = colours
    .filter(key =>
      appliesTo(
        COLOR_FIELDS.find(f => f.key === key)!,
        state.world.kind,
      ),
    )
    .map(key => colourControl(key))
  if (!rows.length && !chips.length) return []
  return [subheading(title), ...rows, ...(chips.length ? [el('div', { class: 'pair' }, ...chips)] : [])]
}
/** One switch for all night light, then each kind of light with its colours. */
function nightControls() {
  const lights = el(
    'div',
    { class: 'night-lights' },
    ...lightGroup('Auroras', ['aurora', 'auroraSpread', 'auroraWidth', 'auroraMotion'], ['aurora', 'auroraTop']),
    ...lightGroup('Cities', ['cityLights', 'cityClustering'], ['cities']),
    ...lightGroup('Other lights', ['lava', 'lightning', 'shallowGlow'], ['lava']),
  )
  const card = featureCard('night')
  const check = card.querySelector<HTMLInputElement>('input')!
  const dim = () => lights.classList.toggle('off', !check.checked)
  check.addEventListener('change', dim)
  dim()
  return [card, lights]
}

function subjectPanel(s: Subject) {
  const body = el('div', { class: 'subject-body' })
  if (s.id === 'world') body.append(...worldControls(s))
  else if (s.id === 'sea') body.append(...seaControls(s))
  else if (s.id === 'night') body.append(...nightControls())
  else if (s.id === 'moons') body.append(...moonControls())
  else body.append(...numberRows(s.numbers), ...colourChips(s.colours), ...detail(s))
  return el(
    'section',
    { class: 'subject', 'aria-labelledby': `subject-${s.id}`, 'data-find': s.title.toLowerCase() },
    el(
      'div',
      { class: 'subject-head' },
      icon(s.icon),
      el('h2', { id: `subject-${s.id}`, text: s.title }),
      button('changed', 'reset', () => resetSubject(s), {
        id: `reset-${s.id}`,
        class: 'chip',
        title: `Reset ${s.title.toLowerCase()}`,
        'data-changes': s.id,
      }),
    ),
    body,
  )
}
function openSubject(id: string) {
  subject = id
  query = find.value = ''
  renderControls()
  controls.scrollTop = 0
}
function railTab(s: Subject) {
  const tab = el(
    'button',
    {
      type: 'button',
      role: 'tab',
      id: `tab-${s.id}`,
      'aria-selected': String(!query && s.id === subject),
      'aria-controls': 'controls',
      tabindex: s.id === subject ? 0 : -1,
    },
    icon(s.icon),
    el('span', { text: s.title }),
  )
  tab.onclick = () => openSubject(s.id)
  tab.onkeydown = event => {
    const step = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 0
    if (!step) return
    event.preventDefault()
    const list = subjects()
    openSubject(list[(list.indexOf(s) + step + list.length) % list.length].id)
    document.getElementById(`tab-${subject}`)?.focus()
  }
  return tab
}
/** The tabs that do not fit the rail, never the open one, wait under a ⋯ button at its end instead of scrolling. */
const railMenu = el('div', { class: 'menu', id: 'rail-menu', popover: true, role: 'menu', 'aria-label': 'More subjects' })
const railMore = button('More', 'more', () => {}, { id: 'rail-more', popovertarget: 'rail-menu', 'aria-haspopup': 'menu' })
document.body.append(railMenu)
const railRow = () => getComputedStyle(rail).flexDirection === 'row'
function fitRail() {
  const tabs = [...rail.querySelectorAll<HTMLElement>('[role="tab"]')]
  const over = () => (railRow() ? rail.scrollWidth > rail.clientWidth : rail.scrollHeight > rail.clientHeight)
  for (const tab of tabs) tab.hidden = false
  rail.append(railMore)
  railMore.hidden = true
  if (over()) {
    railMore.hidden = false
    for (let i = tabs.length - 1; i >= 0 && over(); i--) if (tabs[i].id !== `tab-${subject}`) tabs[i].hidden = true
  }
  const rest = subjects().filter(s => document.getElementById(`tab-${s.id}`)?.hidden)
  railMore.hidden = !rest.length
  railMenu.replaceChildren(
    ...rest.map(s => {
      return button(
        s.title,
        s.icon,
        () => {
          railMenu.hidePopover()
          openSubject(s.id)
          document.getElementById(`tab-${s.id}`)?.focus()
        },
        { role: 'menuitem' },
      )
    }),
  )
}
railMenu.addEventListener('toggle', () => {
  if (railRow()) return placeMenu(railMenu, railMore, true)
  const box = railMore.getBoundingClientRect()
  railMenu.style.left = `${box.right + 6}px`
  railMenu.style.top = `${Math.max(8, box.bottom - railMenu.offsetHeight)}px`
})
new ResizeObserver(fitRail).observe(rail)
/** With a search, only the rows that match stay, under the subjects that hold them. */
function filterControls() {
  const words = query.toLowerCase().split(/\s+/)
  const hit = (node: Element | null | undefined) => Boolean(node && words.every(word => node.getAttribute('data-find')!.includes(word)))
  let found = false
  for (const section of controls.querySelectorAll<HTMLElement>('.subject')) {
    let shown = hit(section)
    if (!shown) {
      section.classList.add('filtered')
      for (const node of section.querySelectorAll<HTMLElement>('[data-find]')) {
        const show =
          hit(node) || hit(node.parentElement?.closest('.card[data-find]')) || [...node.querySelectorAll('[data-find]')].some(hit)
        node.hidden = !show
        shown ||= show
      }
    }
    section.hidden = !shown
    found ||= shown
  }
  if (!found) controls.append(el('p', { class: 'help empty', text: `No setting matches “${query}”.` }))
}

/** Hang a popover menu beside its button, inside the window: under it, or over it for the transport at the stage's foot. */
function placeMenu(menu: HTMLElement, anchor: HTMLElement, above = false) {
  const box = anchor.getBoundingClientRect()
  menu.style.top = `${above ? box.top - menu.offsetHeight - 8 : box.bottom + 6}px`
  menu.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8))}px`
}
/** An icon button that pops up one choice among a few. */
function choiceMenu<T extends string>(
  id: string,
  iconName: IconName,
  label: string,
  values: readonly { id: T; label: string; note?: string }[],
  value: T,
  action: (value: T) => void,
) {
  const menu = el('div', { class: 'menu', id: `${id}-menu`, popover: true, role: 'radiogroup', 'aria-label': label })
  for (const v of values) {
    const option = button(v.label, undefined, () => action(v.id), {
      role: 'radio',
      'aria-checked': String(v.id === value),
      id: `${id}-${v.id}`,
    })
    if (v.note) option.append(el('small', { text: v.note }))
    menu.append(option)
  }
  const opener = button('', iconName, () => {}, {
    id,
    class: 'tool',
    title: `${label}: ${values.find(v => v.id === value)?.label}`,
    popovertarget: menu.id,
  })
  menu.addEventListener('toggle', () => placeMenu(menu, opener, true))
  return [opener, menu]
}

/** Solar playback is local to the preview. Neither switch changes the exported world. */
function solarMenu() {
  const menu = el('div', { class: 'menu solar', id: 'sun-menu', popover: true, role: 'group', 'aria-label': 'Sun and seasons' })
  const opener = button('', 'light', () => {}, { id: 'sun', class: 'tool', title: 'Sun and seasons', popovertarget: menu.id })
  const hint = el('p', { class: 'help', role: 'status' })
  function toggle(key: 'orbit' | 'follow', label: string) {
    const input = el('input', { id: key, type: 'checkbox', class: 'switch', checked: state.solar[key] })
    input.onchange = () => {
      changeSolar(state, resolved, { [key]: input.checked })
      sync()
      changed()
    }
    return el('label', { class: 'solar-row' }, label, input)
  }
  function period(key: 'day' | 'year', label: string, unit: string) {
    const input = el('input', { id: key, type: 'number', min: 1, max: solarLimits[key], step: 'any', value: state.solar[key] })
    input.onchange = () => {
      if (input.validity.valid && input.value) {
        changeSolar(state, resolved, { [key]: input.valueAsNumber })
        sync()
        changed()
      }
      input.value = String(state.solar[key])
    }
    menu.append(el('label', { class: 'solar-row' }, label, input, el('span', { text: unit })))
    return input
  }
  function seek(evening: boolean) {
    if (!state.solar.follow) {
      changeSolar(state, resolved, { follow: true })
      element<HTMLInputElement>('follow').checked = true
    }
    sync()
    if (seekSun(state, resolveWorld(shownWorld(state)), FRAMINGS[state.view].centre, evening)) menu.hidePopover()
    else hint.textContent = 'No sunrise or sunset at this latitude today. Drag closer to the equator.'
    changed()
  }
  menu.append(el('h2', { text: 'Sun and seasons' }), toggle('follow', 'Follow surface'), toggle('orbit', 'Orbit the sun'), el('hr'))
  const day = period('day', 'Day length', 'sec')
  const year = period('year', 'Year length', 'days')
  menu.append(hint)
  if (state.view !== 'moon')
    menu.append(
      el(
        'div',
        { class: 'solar-seek' },
        button('Sunrise', 'light', () => seek(false)),
        button('Sunset', 'night', () => seek(true)),
      ),
    )
  function sync() {
    const active = state.solar.follow || state.solar.orbit
    opener.classList.toggle('selected', active)
    day.disabled = !active
    year.disabled = !state.solar.orbit
    hint.textContent = active
      ? `At ${state.speed}×, a day takes ${roundSpeed(state.solar.day / state.speed)} s. Day length overrides Spin speed in this preview.`
      : 'Follow one spot through the day or orbit the sun to see the seasons.'
  }
  sync()
  menu.addEventListener('toggle', () => {
    if (!menu.matches(':popover-open')) return
    sync()
    menu.style.maxHeight = `${Math.max(100, opener.getBoundingClientRect().top - 16)}px`
    placeMenu(menu, opener, true)
  })
  return [opener, menu]
}

/** Play, speed, camera and quality: the view, on the stage and out of the planet's settings. */
function renderTransport() {
  const speed = range({
    id: 'speed',
    min: -1,
    max: 4,
    step: 0.01,
    value: Math.log10(state.speed),
    defaultValue: Math.log10(SPEED_DEFAULT),
    help: 'speed-help',
  })
  const speedText = el('output', { for: 'speed', text: `${roundSpeed(state.speed)}×` })
  const speedRow = el(
    'div',
    { class: `control speed${state.speed === SPEED_DEFAULT ? '' : ' modified'}` },
    el('label', { for: 'speed', text: 'Speed' }),
    speed.track,
    speedText,
    button(
      '',
      'reset',
      () => {
        state.speed = SPEED_DEFAULT
        persist()
        renderControls()
      },
      { id: 'reset-speed', class: 'reset', title: `Reset speed to ${SPEED_DEFAULT}×` },
    ),
    info('speed-help', 'Speed', 'Clock seconds per real second while playing. Spin, clouds, moons and night lights follow the clock.'),
  )
  // Logarithmic: one notch is the same ratio anywhere from 0.1× to 10000×.
  speed.input.addEventListener('input', () => {
    state.speed = roundSpeed(10 ** Number(speed.input.value))
    speedText.textContent = `${state.speed}×`
    speedRow.classList.toggle('modified', state.speed !== SPEED_DEFAULT)
    persist()
  })
  transport.replaceChildren(
    button(
      '',
      state.playing ? 'pause' : 'play',
      () => {
        state.playing = !state.playing
        changed()
        renderControls()
      },
      { id: 'play', class: 'tool primary', title: state.playing ? 'Pause' : 'Play' },
    ),
    el('output', { id: 'time', 'aria-label': 'Clock', text: clockText(state.time) }),
    speedRow,
    el('span', { class: 'divider' }),
    ...(state.world.kind === 'star' ? [] : solarMenu()),
    ...choiceMenu(
      'camera',
      'camera',
      'Camera',
      (Object.keys(FRAMINGS) as Framing[])
        .filter(id => state.world.kind !== 'star' || (id !== 'night' && id !== 'moon'))
        .map(id => ({ id, label: FRAMINGS[id].label })),
      state.view,
      id => {
        state.view = id
        state.zoom = 1
        state.orientation = identityOrientation()
        changed()
        renderControls()
      },
    ),
    ...choiceMenu(
      'quality',
      'cog',
      'Quality',
      QUALITIES.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
      state.quality,
      q => {
        state.quality = q
        changed(document.getElementById('quality') ?? undefined)
        renderControls()
      },
    ),
    button('', 'reset', resetOrientation, { id: 'reset-orientation', class: 'tool', title: 'Reset orientation' }),
  )
}

function renderControls() {
  if (state.world.kind === 'star' && (state.view === 'night' || state.view === 'moon')) state.view = 'globe'
  const scroll = controls.scrollTop,
    focused = document.activeElement?.id
  resolved = resolveWorld(state.world)
  const list = subjects()
  if (!list.some(s => s.id === subject)) subject = 'world'
  rail.replaceChildren(...list.map(railTab))
  fitRail()
  controls.replaceChildren(...(query ? list : list.filter(s => s.id === subject)).map(subjectPanel))
  controls.setAttribute('aria-labelledby', `tab-${subject}`)
  if (query) filterControls()
  renderTransport()
  showChanges()
  controls.scrollTop = scroll
  if (focused && document.activeElement === document.body) document.getElementById(focused)?.focus()
}
find.oninput = () => {
  query = find.value.trim()
  renderControls()
  controls.scrollTop = 0
}
find.onkeydown = event => {
  if (event.key !== 'Escape') return
  query = find.value = ''
  renderControls()
}
window.addEventListener('keydown', event => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || wizard.open) return
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
  event.preventDefault()
  find.focus()
})

/* --------------------------------------------------------------- share --- */

async function writeClipboard(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    status.textContent = done
  } catch {
    const area = element<HTMLTextAreaElement>('copy-fallback')
    area.hidden = false
    area.value = text
    area.focus()
    area.select()
    area.onblur = () => (area.hidden = true)
    status.textContent = 'Copy the selected text.'
  }
}
const shareMenu = element('share-menu')
const copyText = () => writeClipboard(copySettings(state), 'Settings copied.')
const copyLink = () => writeClipboard(location.href, 'Link copied.')
function exportWorld() {
  const blob = new Blob([`${worldToJson(state.world)}\n`], { type: 'application/json' })
  const link = el('a', { href: URL.createObjectURL(blob), download: `planetory-${state.world.kind}-${state.world.seed}.json` })
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  status.textContent = 'World exported.'
}
function importWorld(text: string) {
  const error = element('import-error')
  try {
    setWorld(worldFromJson(text), undefined, true)
    error.textContent = ''
    element<HTMLDialogElement>('import').close()
    status.textContent = 'World imported.'
  } catch (problem) {
    error.textContent = problem instanceof Error ? problem.message : String(problem)
  }
}
/** The graphics card's name, where the browser tells. */
function graphicsCard() {
  const gl = document.createElement('canvas').getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return name || 'unknown'
}
/**
 * Opens a new issue on GitHub with this world's link and the machine filled in.
 * Nothing is sent until the visitor submits that form, and every field can be edited there first.
 */
function reportProblem() {
  const query = new URLSearchParams({
    template: 'bug.yml',
    world: location.href,
    environment: [`Planetory ${version}`, `three.js r${REVISION}`, navigator.userAgent, `Graphics: ${graphicsCard()}`].join('\n'),
  })
  open(`https://github.com/oscar-green/planetory/issues/new?${query}`, '_blank', 'noopener')
}
element<HTMLFormElement>('import-form').onsubmit = event => {
  event.preventDefault()
  importWorld(element<HTMLTextAreaElement>('import-text').value)
}
element<HTMLInputElement>('import-file').onchange = async event => {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) element<HTMLTextAreaElement>('import-text').value = await file.text()
}
element('import-cancel').onclick = () => element<HTMLDialogElement>('import').close()
const shareButton = element('share')
const report = button('Report a problem', 'warning', () => {
  shareMenu.hidePopover()
  reportProblem()
})
report.append(el('small', { text: 'Opens a GitHub issue with this link, your browser and your graphics card filled in.' }))
shareButton.prepend(icon('share'))
shareMenu.append(
  ...(
    [
      ['Copy settings', 'copy', copyText],
      ['Copy link', 'link', copyLink],
      ['Export world', 'download', exportWorld],
      ['Import world', 'upload', () => element<HTMLDialogElement>('import').showModal()],
    ] as const
  ).map(([label, iconName, action]) =>
    button(label, iconName, () => {
      shareMenu.hidePopover()
      action()
    }),
  ),
  el('p', {
    class: 'help',
    text: 'A world file holds the world description: kind, seed and every change you made. It does not hold the view.',
  }),
  el('hr'),
  report,
)
shareMenu.addEventListener('toggle', () => placeMenu(shareMenu, shareButton))

/* ----------------------------------------------------- header and stage --- */

const resetButton = element('reset')
resetButton.prepend(icon('reset'))
resetButton.onclick = () => {
  state = defaults()
  changed(resetButton)
  renderControls()
}
element('preparing').prepend(el('span', { class: 'spinner', 'aria-hidden': 'true' }))

window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.data?.source !== 'planet-viewer-frame') return
  const preview = [visible, preparing].find(p => p && event.source === p.element.contentWindow)
  if (!preview) return
  if (event.data.disc && preview === visible) disc = event.data.disc
  if (event.data.disc) preview.disc = event.data.disc
  if (event.data.loaded) send(preview)
  if (event.data.ready && preview === preparing) {
    preview.prepared = true
    preview.grade = event.data.grade
    // Ask for an immediate draw at the latest live view. Any drawing from then on may swap in,
    // even if the clock has moved on meanwhile: the frame applies every later message too.
    send(preview)
    preview.presentFrom = revision
  }
  if (event.data.ready && preview === visible && event.data.build) {
    // The visible frame has swapped in a planet it built in place, already drawn at the newest view.
    preview.build = event.data.build
    preview.grade = event.data.grade
    const next = preview.next
    if (next && event.data.build === next.build) {
      preview.key = next.key
      preview.next = undefined
      shown()
    } else {
      // That build's cancellation crossed its swap: the frame shows a world no longer wanted, so build the wanted one.
      preview.key = ''
      if (!preview.next && !preparing) {
        showPreparing(true)
        clearTimeout(buildTimer)
        buildTimer = window.setTimeout(rebuild, BUILD_WAIT)
      }
    }
  }
  if (preview === preparing && preview.prepared && event.data.presented >= (preview.presentFrom ?? Infinity)) {
    const old = visible
    visible = preview
    preparing = undefined
    visible.element.style.opacity = '1'
    // The first planet of the page rises out of the dark stage; later swaps stay instant (same picture, new frame).
    if (!old && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      visible.element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' })
    visible.element.title = 'Planet renderer'
    visible.element.dataset.visible = 'true'
    disc = visible.disc
    dispose(old)
    const g = visible.grade
    const before = JSON.stringify(gradeDefaults)
    gradeDefaults = g
      ? {
          exposure: g.exposure,
          saturation: g.chroma,
          landContrast: g.contrast,
          olive: g.olive,
          oceanLightness: g.ocean[0],
          oceanSaturation: g.ocean[1],
          coldShadow: g.coldShadow,
        }
      : {}
    ready = true
    document.body.dataset.ready = 'true'
    showPreparing(false)
    if (JSON.stringify(gradeDefaults) !== before && (query || subject === 'light')) renderControls()
    element('metrics').textContent = 'Measuring…'
    status.textContent = 'Ready'
  }
  if (event.data.error && (preview === preparing || event.data.build === preview.next?.build)) {
    status.textContent = `Preparation failed: ${event.data.error}`
    // The visible planet stays.
    if (preview === preparing) {
      dispose(preparing)
      preparing = undefined
    } else preview.next = undefined
    showPreparing(false)
    if (!visible) document.body.dataset.ready = 'error'
    wizard.preparationFailed(event.data.error)
  }
  if (event.data.metrics && preview === visible) {
    const m = event.data.metrics
    const pacing = m.p95 === undefined ? '' : ` · frame p95 ${m.p95.toFixed(1)} ms`
    element('metrics').textContent =
      `GPU ${m.gpu === null ? 'n/a' : `${m.gpu.toFixed(2)} ms`} · ${m.fps.toFixed(0)} FPS${pacing} · ${m.draws} draws · prepared in ${(m.prepMs / 1000).toFixed(2)} s · textures ≈ ${(m.memory / 1048576).toFixed(1)} MiB`
  }
})

/** The visible frame shows the wanted planet: refresh what depends on it. */
function shown() {
  if (!visible) return
  const g = visible.grade
  const before = JSON.stringify(gradeDefaults)
  gradeDefaults = g
    ? {
        exposure: g.exposure,
        saturation: g.chroma,
        landContrast: g.contrast,
        olive: g.olive,
        oceanLightness: g.ocean[0],
        oceanSaturation: g.ocean[1],
        coldShadow: g.coldShadow,
      }
    : {}
  ready = true
  document.body.dataset.ready = 'true'
  showPreparing(false)
  if (JSON.stringify(gradeDefaults) !== before && (query || subject === 'light')) renderControls()
  element('metrics').textContent = 'Measuring…'
  status.textContent = 'Ready'
}

const gesture = element('gesture'),
  pointers = new Map<number, { x: number; y: number }>()
const distance = () => {
  const [a, b] = [...pointers.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}
gesture.onpointerdown = e => {
  // A double-click selection would let the browser take over the next orbit as a text drag.
  e.preventDefault()
  if (e.isTrusted) gesture.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
}
gesture.onpointermove = e => {
  const previous = pointers.get(e.pointerId)
  if (!previous) return
  const before = distance()
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size === 2) state.zoom = Math.min(8, Math.max(0.2, (state.zoom * distance()) / Math.max(1, before)))
  else if (disc)
    state.orientation = turnOrientation(
      state.orientation,
      e.clientX - previous.x,
      e.clientY - previous.y,
      (disc.radius * state.zoom) / disc.zoom,
    )
  changed()
}
function resetOrientation() {
  state.orientation = identityOrientation()
  changed()
}
gesture.ondblclick = resetOrientation
const release = (e: PointerEvent) => pointers.delete(e.pointerId)
gesture.onpointerup = release
gesture.onpointercancel = release
gesture.onwheel = e => {
  e.preventDefault()
  state.zoom = Math.min(
    8,
    Math.max(0.2, state.zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? gesture.clientHeight : 1) * 0.001)),
  )
  changed()
}

let previous = performance.now()
function tick(now: number) {
  if (ready && state.playing && !wizard.open) {
    state.time += Math.min(0.1, (now - previous) / 1000) * state.speed
    send()
    const clock = document.getElementById('time')
    const text = clockText(state.time)
    if (clock && clock.textContent !== text) clock.textContent = text
  }
  previous = now
  requestAnimationFrame(tick)
}

/* -------------------------------------------------------------- wizard --- */

/** The editor as the wizard's reveal ends: this world, the globe framing, the clock at zero. */
function revealState(world: WorldDescription): Settings {
  return { ...state, world, view: 'globe', orientation: identityOrientation(), zoom: 1, time: 0 }
}
const wizard = createWizard(element('wizard'), {
  prepare(world) {
    state = revealState(world)
    changed()
  },
  ready(world) {
    const wanted = revealState(world)
    return Boolean(
      ready &&
      visible &&
      !preparing &&
      !visible.next &&
      visible.key === preparationKey(wanted) &&
      JSON.stringify(state.world) === JSON.stringify(world),
    )
  },
  disc() {
    const rect = element('stage').getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, r: (FRAMINGS.globe.fill * rect.height) / 2 }
  },
  open(world, replace) {
    state = revealState(world)
    history[replace ? 'replaceState' : 'pushState'](null, '', `${location.pathname}?${settingsQuery(state)}`)
    wizard.hide()
    renderControls()
    changed()
  },
})
const newPlanet = element('new-planet')
newPlanet.prepend(icon('plus'))
newPlanet.onclick = () => wizard.show({ step: 'seed', world: newWorld(state.world.kind, randomSeed()) }, true)

window.addEventListener('popstate', () => {
  const address = readWizard(location.search)
  if (address) {
    wizard.show(address)
    return
  }
  wizard.hide()
  state = readSettings(location.search)
  renderControls()
  changed()
})
// A page kept for the back button comes back without a planet: its frames freed their renderers on pagehide.
// Build the wanted one again in a fresh frame.
window.addEventListener('pageshow', event => {
  if (!event.persisted) return
  clearTimeout(buildTimer)
  cancel()
  dispose(visible)
  visible = undefined
  ready = false
  rebuild()
})
if (startupProblem) status.textContent = `The address held an invalid world (${startupProblem}); showing the default one.`
renderControls()
const front = readWizard(location.search)
if (front) {
  // The front door picked a seed: the address keeps it, so a refresh or Back shows the same planet.
  history.replaceState(null, '', `${location.pathname}?${wizardQuery(front)}`)
  wizard.show(front)
} else {
  changed()
  rebuild()
}
// The page is up: drop the inline first frame (planet-viewer.html) in the same frame the live page appears.
document.documentElement.classList.add('live')
document.getElementById('boot')?.remove()
requestAnimationFrame(tick)
