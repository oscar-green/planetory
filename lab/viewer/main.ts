import './style.css'
import './docsLink.js'
import {
  appliesTo,
  changeKind,
  COLOR_FIELDS,
  DAY_SECONDS,
  MAX_RING_BANDS,
  newWorld,
  NUMBER_FIELDS,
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
import { LOOK_PARAMETERS, PLANET_FEATURES, type PlanetGrade } from './dev.js'
import { icon, type IconName } from './icons.js'
import { identityOrientation, turnOrientation } from './orientation.js'
import {
  copySettings,
  defaults,
  FRAMINGS,
  frameQuery,
  preparationKey,
  readSettings,
  settingsQuery,
  type Framing,
  type Settings,
} from './settings.js'
import type { FrameMessage } from './frame.js'
import { randomSeed, readWizard, wizardQuery } from './wizard/steps.js'
import { createWizard } from './wizard/wizard.js'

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
  comparing = false,
  ready = false,
  disc: { radius: number; zoom: number } | undefined,
  resolved: ResolvedWorld = resolveWorld(state.world),
  gradeDefaults: Record<string, number> = {},
  waitingControl: HTMLElement | undefined,
  buildTimer = 0,
  urlTimer = 0
const controls = element('controls'),
  status = element('status'),
  stage = element('frames'),
  openSections = new Set(['view'])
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
  const key = preparationKey(state, comparing)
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
  const query = frameQuery(state, comparing)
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
  const key = preparationKey(state, comparing)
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

function section(id: string, title: string, iconName: IconName) {
  const details = el('details', { class: 'section', 'data-section': id, open: openSections.has(id) })
  details.ontoggle = () => (details.open ? openSections.add(id) : openSections.delete(id))
  const body = el('div', { class: 'section-body' })
  details.append(el('summary', {}, icon(iconName), el('span', { text: title }), icon('chevron', 'icon chevron')), body)
  controls.append(details)
  return body
}
function subheading(text: string) {
  return el('h3', { text })
}
const format = (value: number, step: number) =>
  step >= 1 ? String(Math.round(value)) : value.toFixed(step < 0.05 ? 2 : 2).replace(/\.?0+$/, '')

/** A labelled range with its value, the default and a reset. */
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
  /** Shows a value; defaults to the number and its unit. */
  display?: (value: number) => string
  onInput: (value: number, row: HTMLElement) => void
  onReset: (row: HTMLElement) => void
}) {
  const show = options.display ?? ((value: number) => `${format(value, options.step)}${options.unit ?? ''}`)
  const row = el('div', { class: `control slider${options.modified ? ' modified' : ''}` })
  const input = el('input', {
    type: 'range',
    id: options.id,
    min: options.min,
    max: options.max,
    step: options.step,
    value: options.value,
    'aria-describedby': options.help ? `${options.id}-help` : undefined,
  })
  const output = el('output', { for: options.id, text: show(options.value) })
  const reset = button('', 'reset', () => options.onReset(row), {
    title: `Reset ${options.label.toLowerCase()} to ${show(options.defaultValue)}`,
    class: 'reset',
  })
  input.oninput = () => {
    const value = Number(input.value)
    output.textContent = show(value)
    row.classList.add('modified')
    options.onInput(value, row)
  }
  // Mark the default on the track.
  const mark = el('span', { class: 'default-mark', title: `Default ${show(options.defaultValue)}` })
  mark.style.left = `${((options.defaultValue - options.min) / (options.max - options.min)) * 100}%`
  row.append(
    el('div', { class: 'control-head' }, el('label', { for: options.id, text: options.label }), output, reset),
    el('div', { class: 'track' }, input, mark),
  )
  if (options.help) row.append(el('p', { class: 'help', id: `${options.id}-help`, text: options.help }))
  return row
}
function colourRow(options: {
  id: string
  label: string
  value: string
  modified: boolean
  onInput: (hex: string, row: HTMLElement) => void
  onReset: (row: HTMLElement) => void
}) {
  const row = el('div', { class: `control colour${options.modified ? ' modified' : ''}` })
  const input = el('input', { type: 'color', id: options.id, value: options.value })
  const hex = el('code', { text: options.value })
  input.oninput = () => {
    hex.textContent = input.value
    row.classList.add('modified')
    options.onInput(input.value, row)
  }
  row.append(
    input,
    el('label', { for: options.id, text: options.label }),
    hex,
    button('', 'reset', () => options.onReset(row), { title: `Reset ${options.label.toLowerCase()} colour`, class: 'reset' }),
  )
  return row
}
function segmented<T extends string>(
  label: string,
  values: readonly { id: T; label: string; icon?: IconName }[],
  value: T,
  action: (value: T, source: HTMLElement) => void,
) {
  const group = el('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label })
  for (const v of values) {
    const b = button(v.label, v.icon, () => action(v.id, b), { role: 'radio', 'aria-checked': String(v.id === value) })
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

function renderControls() {
  const scroll = controls.parentElement?.scrollTop ?? 0
  controls.replaceChildren()
  resolved = resolveWorld(state.world)
  const kind = worldKind(state.world.kind)!,
    solid = kind.body === 'solid'

  // View
  const view = section('view', 'View', 'view')
  view.append(
    subheading('Motion'),
    numberControl(NUMBER_FIELDS.find(f => f.key === 'spin')!),
    slider({
      id: 'time',
      label: 'Clock',
      help: 'Clock time in seconds: spin, clouds, moons and night lights follow it.',
      min: 0,
      max: Math.max(DAY_SECONDS * 10, Math.ceil(state.time) + DAY_SECONDS),
      step: 1,
      value: state.time,
      defaultValue: 0,
      modified: state.time !== 0,
      unit: ' s',
      onInput: value => {
        state.time = value
        changed()
      },
      onReset: () => {
        state.time = 0
        changed()
        renderControls()
      },
    }),
    // Logarithmic: one notch is the same ratio anywhere from 0.1× to 10000×.
    slider({
      id: 'speed',
      label: 'Animation speed',
      help: 'Clock seconds per real second while playing.',
      min: -1,
      max: 4,
      step: 0.01,
      value: Math.log10(state.speed),
      defaultValue: Math.log10(SPEED_DEFAULT),
      modified: state.speed !== SPEED_DEFAULT,
      display: value => `${roundSpeed(10 ** value)}×`,
      onInput: value => {
        state.speed = roundSpeed(10 ** value)
        persist()
      },
      onReset: () => {
        state.speed = SPEED_DEFAULT
        persist()
        renderControls()
      },
    }),
    el(
      'div',
      { class: 'row' },
      button(
        state.playing ? 'Pause' : 'Play',
        state.playing ? 'pause' : 'play',
        () => {
          state.playing = !state.playing
          changed()
          renderControls()
        },
        { id: 'play' },
      ),
    ),
    subheading('Framing'),
    el('p', { class: 'help', text: 'Night side puts the sun behind the planet, whatever the light settings say.' }),
    segmented(
      'Framing',
      (Object.keys(FRAMINGS) as Framing[]).map(id => ({ id, label: FRAMINGS[id].label })),
      state.view,
      id => {
        state.view = id
        state.zoom = 1
        state.orientation = identityOrientation()
        changed()
        renderControls()
      },
    ),
    subheading('Quality'),
    segmented(
      'Quality',
      (['low', 'medium', 'high'] as const).map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
      state.quality,
      (q, source) => {
        state.quality = q
        changed(source)
        renderControls()
      },
    ),
    slider({
      id: 'zoom',
      label: 'Zoom',
      min: 0.2,
      max: 8,
      step: 0.01,
      value: state.zoom,
      defaultValue: 1,
      modified: state.zoom !== 1,
      unit: '×',
      onInput: value => {
        state.zoom = value
        changed()
      },
      onReset: () => {
        state.zoom = 1
        changed()
        renderControls()
      },
    }),
  )
  const sky = el('input', { type: 'checkbox', id: 'sky', class: 'switch' })
  sky.checked = state.sky
  const skyRow = el(
    'div',
    { class: 'control feature' },
    sky,
    el('label', { for: 'sky' }, el('span', { text: 'Star sky' }), el('small', { text: 'A field of background stars.' })),
  )
  sky.onchange = () => {
    state.sky = sky.checked
    changed(skyRow)
  }
  view.append(skyRow, el('div', { class: 'row' }, button('Reset orientation', 'reset', resetOrientation)))

  // World
  const world = section('world', 'World', 'world')
  const kinds = el('div', { class: 'kinds', role: 'radiogroup', 'aria-label': 'Kind of world' })
  for (const k of WORLD_KINDS) {
    const b = button(
      k.label,
      k.id as IconName,
      () => {
        if (k.id === state.world.kind) return
        setWorld(changeKind(state.world, k.id as KindId), b, true)
      },
      { role: 'radio', 'aria-checked': String(k.id === kind.id), title: k.description, class: k.id === kind.id ? 'kind selected' : 'kind' },
    )
    kinds.append(b)
  }
  world.append(kinds, el('p', { class: 'help kind-help', text: kind.description }))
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
    { class: 'seed-row' },
    el('label', { for: 'seed', text: 'Seed' }),
    seedInput,
    button('Random', 'dice', () => edit(w => (w.seed = crypto.getRandomValues(new Uint32Array(1))[0]), seedRow, true), {
      title: 'Random seed',
    }),
  )
  world.append(seedRow)
  if (solid) {
    world.append(
      el(
        'div',
        { class: 'control toggle-row' },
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
      ),
    )
  }

  // Climate, surface, night or bands
  const shape = section('climate', solid ? 'Climate and surface' : 'Bands and weather', 'climate')
  const groups = solid
    ? ([
        ['climate', 'Climate'],
        ['surface', 'Surface'],
        ['night', 'Night side'],
      ] as const)
    : ([['giant', 'Cloud bands']] as const)
  for (const [group, title] of groups) {
    shape.append(subheading(title))
    for (const field of NUMBER_FIELDS as readonly NumberField[])
      if (field.group === group && appliesTo(field, state.world.kind)) shape.append(numberControl(field))
  }

  // Colours
  const colours = section('colours', 'Colours', 'colours')
  if (solid)
    colours.append(el('p', { class: 'help', text: 'Atmosphere colour takes a moment while new scattering tables are calculated.' }))
  const colourGroups = solid
    ? ([
        ['land', 'Land'],
        ['vegetation', 'Vegetation'],
        ['water', 'Water'],
        ['sky', 'Sky'],
        ['night', 'Night'],
      ] as const)
    : ([['bands', 'Bands and storms']] as const)
  for (const [group, title] of colourGroups) {
    const grid = el('div', { class: 'colour-grid' })
    for (const field of COLOR_FIELDS) if (field.group === group && appliesTo(field, state.world.kind)) grid.append(colourControl(field.key))
    colours.append(subheading(title), grid)
  }
  colours.append(button('Reset all colours', 'reset', () => edit(w => delete w.colors, undefined, true), { class: 'wide' }))

  // Moons and rings
  const bodies = section('bodies', 'Moons and rings', 'moons')
  const moonCount = state.world.moons ?? resolved.defaults.moons
  bodies.append(
    subheading('Moons'),
    segmented(
      'Number of moons',
      [0, 1, 2, 3, 4].map(n => ({ id: String(n), label: String(n) })),
      String(moonCount),
      (n, source) => edit(w => (Number(n) === resolved.defaults.moons ? delete w.moons : (w.moons = Number(n))), source, true),
    ),
    el('p', { class: 'help', text: 'Size and orbit follow the seed. The first two moons cast shadows.' }),
    numberControl(NUMBER_FIELDS.find(f => f.key === 'moonSize')!),
    colourControl('moons', 'Moon colour'),
    subheading('Rings'),
  )
  const rings = state.world.rings ?? []
  rings.forEach((band, index) => {
    const card = el('div', { class: 'ring-card' })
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
      colourRow({
        id: `ring-${index}-color`,
        label: 'Colour',
        value: band.color,
        modified: false,
        onInput: (hex, row) => setBand({ color: hex }, row),
        onReset: row => setBand({ color: '#c8b89a' }, row, true),
      }),
    )
    bodies.append(card)
  })
  if (rings.length < MAX_RING_BANDS)
    bodies.append(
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
        { class: 'wide' },
      ),
    )
  bodies.append(el('p', { class: 'help', text: 'Edges are in planet radii. Rings lie in the equator and tilt with the axis.' }))

  // Light
  const light = section('light', 'Light', 'light')
  for (const key of ['sunAzimuth', 'sunElevation', 'ambient', 'axisTilt'] as const)
    light.append(numberControl(NUMBER_FIELDS.find(f => f.key === key)!))
  light.append(colourControl('sun', 'Sunlight colour'))

  // Features
  const features = section('features', 'Features', 'features')
  features.append(
    el(
      'div',
      { class: 'row' },
      button('All on', 'on', () => {
        state.off = []
        changed(features)
        renderControls()
      }),
      button('All off', 'off', () => {
        state.off = PLANET_FEATURES.map(f => f.id)
        changed(features)
        renderControls()
      }),
    ),
  )
  for (const feature of PLANET_FEATURES) {
    const id = `feature-${feature.id}`
    const check = el('input', { type: 'checkbox', id, class: 'switch' })
    check.checked = !state.off.includes(feature.id)
    const row = el(
      'div',
      { class: 'control feature' },
      check,
      el('label', { for: id }, el('span', { text: feature.label }), el('small', { text: feature.description })),
    )
    check.onchange = () => {
      state.off = check.checked ? state.off.filter(f => f !== feature.id) : [...state.off, feature.id]
      changed(row)
    }
    features.append(row)
  }

  // Parameters
  const parameters = section('parameters', 'Parameters', 'parameters')
  parameters.append(
    el('p', {
      class: 'help',
      text: 'Multipliers of the style’s own values; 1× leaves it unchanged. A switched-off feature ignores its sliders.',
    }),
  )
  for (const feature of PLANET_FEATURES) {
    const list = LOOK_PARAMETERS.filter(p => p.feature === feature.id)
    if (!list.length) continue
    parameters.append(subheading(feature.label))
    for (const p of list) {
      const base = gradeDefaults[p.id]
      parameters.append(
        slider({
          id: `parameter-${p.id}`,
          label: p.label,
          help: base === undefined ? undefined : `Style value ${base}`,
          min: p.min,
          max: p.max,
          step: 0.05,
          value: state.parameters[p.id] ?? 1,
          defaultValue: 1,
          modified: state.parameters[p.id] !== undefined,
          unit: '×',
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
        }),
      )
    }
  }

  // Share
  const share = section('share', 'Share', 'share')
  share.append(
    el('div', { class: 'row' }, button('Copy settings', 'copy', copyText), button('Copy link', 'link', copyLink)),
    el(
      'div',
      { class: 'row' },
      button('Export world', 'download', exportWorld),
      button('Import world', 'upload', () => element<HTMLDialogElement>('import').showModal()),
    ),
    el('p', {
      class: 'help',
      text: 'A world file holds the world description: kind, seed and every change you made. It does not hold the view.',
    }),
  )
  if (controls.parentElement) controls.parentElement.scrollTop = scroll
}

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
element<HTMLFormElement>('import-form').onsubmit = event => {
  event.preventDefault()
  importWorld(element<HTMLTextAreaElement>('import-text').value)
}
element<HTMLInputElement>('import-file').onchange = async event => {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) element<HTMLTextAreaElement>('import-text').value = await file.text()
}
element('import-cancel').onclick = () => element<HTMLDialogElement>('import').close()

/* ----------------------------------------------------- header and stage --- */

function compare(value: boolean) {
  if (comparing === value) return
  comparing = value
  clearTimeout(buildTimer)
  rebuild()
}
const compareButton = element('compare')
compareButton.prepend(icon('compare'))
compareButton.onpointerdown = event => {
  if (event.isTrusted) compareButton.setPointerCapture(event.pointerId)
  compare(true)
}
compareButton.onpointerup = () => compare(false)
compareButton.onpointercancel = () => compare(false)
compareButton.onkeydown = event => {
  if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) compare(true)
}
compareButton.onkeyup = () => compare(false)
window.addEventListener('keydown', event => {
  if (
    event.code === 'KeyC' &&
    !event.repeat &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLTextAreaElement)
  ) {
    event.preventDefault()
    compare(true)
  }
})
window.addEventListener('keyup', event => {
  if (event.code === 'KeyC') compare(false)
})
window.addEventListener('blur', () => compare(false))
const resetButton = element('reset')
resetButton.prepend(icon('reset'))
resetButton.onclick = () => {
  state = defaults()
  comparing = false
  element('compare-label').hidden = true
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
    shown()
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
    element('metrics').textContent =
      `GPU ${m.gpu === null ? 'n/a' : `${m.gpu.toFixed(2)} ms`} · ${m.fps.toFixed(0)} FPS · prepared in ${(m.prepMs / 1000).toFixed(2)} s · textures ≈ ${(m.memory / 1048576).toFixed(1)} MiB`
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
  if (JSON.stringify(gradeDefaults) !== before && openSections.has('parameters')) renderControls()
  element('compare-label').hidden = !comparing
  element('metrics').textContent = 'Measuring…'
  status.textContent = comparing ? 'Every feature off · release to restore' : 'Ready'
}

const gesture = element('gesture'),
  pointers = new Map<number, { x: number; y: number }>()
const distance = () => {
  const [a, b] = [...pointers.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}
gesture.onpointerdown = e => {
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

let previous = performance.now(),
  lastSaved = previous
function tick(now: number) {
  if (ready && state.playing && !wizard.open) {
    state.time += Math.min(0.1, (now - previous) / 1000) * state.speed
    send()
    const clock = document.getElementById('time') as HTMLInputElement | null
    if (clock) {
      if (state.time > Number(clock.max)) clock.max = String(Math.ceil(state.time))
      clock.value = String(state.time)
      const output = clock.closest('.control')?.querySelector('output')
      if (output) output.textContent = `${Math.round(state.time)} s`
    }
    if (now - lastSaved > 500) {
      persist()
      lastSaved = now
    }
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
