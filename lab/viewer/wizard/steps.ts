import {
  changeKind,
  newWorld,
  NUMBER_FIELDS,
  parseWorld,
  resolveWorld,
  WORLD_KINDS,
  worldFromParams,
  worldKind,
  worldToParams,
  type KindId,
  type NumberKey,
  type RingBand,
  type WorldDescription,
} from 'planetory'

/*
 * The wizard's steps: one per layer the renderer builds, each with a sentence
 * and one to three choices that edit the world description itself. Then "All
 * layers" and the reveal. Everything here is pure, so the step lists, the
 * choices and the address round trip are testable without a page.
 */

export type LayerId =
  'seed' | 'plates' | 'terrain' | 'climate' | 'water' | 'light' | 'air' | 'weather' | 'orbit' | 'bands' | 'flow' | 'storms'
export type StepId = LayerId | 'layers' | 'reveal'

export type Option = { id: string; label: string }
/** Pick one option, or set a count (a whole-number field of the world). The seed is not a choice: the front door picks one. */
export type Choice = { id: string; label: string; options: Option[] } | { id: CountKey; label: string; count: CountKey; noun: string }
export type CountKey = 'plates' | 'stormCount'
export type Step = { id: StepId; title: string; short: string; text: string; choices: Choice[] }

const relative = (lower: string, higher: string): Option[] => [
  { id: 'lower', label: lower },
  { id: 'default', label: 'Default' },
  { id: 'higher', label: higher },
]
const MOONS: Choice = { id: 'moons', label: 'Moons', options: [0, 1, 2, 3, 4].map(n => ({ id: String(n), label: String(n) })) }
const RINGS: Choice = {
  id: 'rings',
  label: 'Rings',
  options: [
    { id: '0', label: 'None' },
    { id: '1', label: 'One band' },
    { id: '2', label: 'Two bands' },
  ],
}
const TILT: Choice = { id: 'tilt', label: 'Tilt', options: relative('Upright', 'Steep') }

const AXIS: Step = {
  id: 'light',
  title: 'Axis',
  short: 'Axis',
  text: 'The planet spins around the line through its poles. Choose how far that axis tilts.',
  choices: [TILT],
}

const ORBIT: Step = {
  id: 'orbit',
  title: 'Moons and rings',
  short: 'Moons',
  text: 'Moons and rings circle in the plane of the equator and cast shadows on the planet.',
  choices: [MOONS, RINGS],
}

const SOLID: Step[] = [
  {
    id: 'seed',
    title: 'Planet type',
    short: 'Planet type',
    text: '',
    choices: [
      { id: 'kind', label: 'Kind', options: [] },
      { id: 'style', label: 'Style', options: [] },
    ],
  },
  {
    id: 'plates',
    title: 'Tectonic plates',
    short: 'Plates',
    text: 'The crust breaks into plates that drift. Where they collide, ranges and island arcs rise; where they part, rifts open.',
    choices: [{ id: 'plates', label: 'Plates', count: 'plates', noun: 'plates' }],
  },
  {
    id: 'terrain',
    title: 'Terrain',
    short: 'Terrain',
    text: 'Plates, erosion and fractal coasts give the height of every point. The sea level decides what is land.',
    choices: [{ id: 'land', label: 'Land', options: relative('Less', 'More') }],
  },
  {
    id: 'climate',
    title: 'Climate and biomes',
    short: 'Climate',
    text: 'Latitude, height and wind-carried rain set temperature and moisture, and those choose desert, forest, tundra or ice.',
    choices: [
      { id: 'warmth', label: 'Temperature', options: relative('Colder', 'Warmer') },
      { id: 'moisture', label: 'Moisture', options: relative('Drier', 'Wetter') },
    ],
  },
  {
    id: 'water',
    title: 'Oceans and rivers',
    short: 'Water',
    text: 'Rain runs downhill into rivers that join and reach the sea; the deepest basins hold lakes.',
    choices: [
      {
        id: 'liquid',
        label: 'Basins hold',
        options: [
          { id: 'water', label: 'Water' },
          { id: 'tar', label: 'Tar' },
        ],
      },
      {
        id: 'ice',
        label: 'Glacier ice',
        options: [
          { id: 'none', label: 'None' },
          { id: 'some', label: 'Some' },
          { id: 'glacial', label: 'Glacial' },
        ],
      },
    ],
  },
  AXIS,
  {
    id: 'air',
    title: 'Atmosphere',
    short: 'Air',
    text: 'A thin shell of air scatters sunlight. It brightens the limb and reddens the light at the terminator.',
    choices: [{ id: 'air', label: 'Air', options: relative('Thin', 'Thick') }],
  },
  {
    id: 'weather',
    title: 'Wind and weather',
    short: 'Weather',
    text: 'Jets and eddies carry the clouds; cyclones and travelling lows wind them into spirals. Cloudy and clear spells come and go.',
    choices: [
      { id: 'clouds', label: 'Clouds', options: relative('Clear', 'Overcast') },
      { id: 'storms', label: 'Storms', options: relative('Calm', 'Stormy') },
    ],
  },
  ORBIT,
]

const GAS: Step[] = [
  SOLID[0],
  {
    id: 'bands',
    title: 'Cloud bands',
    short: 'Bands',
    text: 'Light zones and dark belts circle the planet, one band per jet.',
    choices: [
      { id: 'bands', label: 'Bands', options: relative('Fewer', 'More') },
      { id: 'contrast', label: 'Contrast', options: relative('Soft', 'Strong') },
    ],
  },
  {
    id: 'flow',
    title: 'Flow',
    short: 'Flow',
    text: 'Neighbouring jets blow in opposite directions; where they shear, the bands fold and curl.',
    choices: [{ id: 'turbulence', label: 'Turbulence', options: relative('Calm', 'Wild') }],
  },
  {
    id: 'storms',
    title: 'Storms',
    short: 'Storms',
    text: 'Long-lived storms sit between the jets and turn the bands around them.',
    choices: [{ id: 'stormCount', label: 'Storms', count: 'stormCount', noun: 'storms' }],
  },
  AXIS,
  ORBIT,
]

const FINAL: Step[] = [
  {
    id: 'layers',
    title: 'All layers',
    short: 'All',
    text: 'Every layer of the planet as a map sheet. Choose a sheet to go back to its step.',
    choices: [],
  },
  {
    id: 'reveal',
    title: 'The planet',
    short: 'Planet',
    text: 'The layers roll up into one globe, and the renderer draws the real planet in its place.',
    choices: [],
  },
]

export function stepsFor(world: WorldDescription): Step[] {
  if (world.kind === 'star')
    return [
      { ...SOLID[0], title: 'Body type', short: 'Body type' },
      {
        ...AXIS,
        title: 'Starlight and rotation',
        text: 'The star emits light across its whole surface. Adjust the brightness, the glow around its edge and the tilt of its axis.',
        choices: [
          { id: 'intensity', label: 'Brightness', options: relative('Dim', 'Bright') },
          { id: 'corona', label: 'Corona', options: relative('None', 'Strong') },
          TILT,
        ],
      },
      { ...FINAL[0], text: 'Choose a sheet to change the star’s style, glow or rotation.' },
      { ...FINAL[1], title: 'The star', short: 'Star', text: 'See the star and its corona in motion.' },
    ]
  return [...(worldKind(world.kind)!.body === 'gas' ? GAS : SOLID), ...FINAL]
}
/** The layer steps only, in build order. */
export function layersFor(world: WorldDescription): Step[] {
  return stepsFor(world).filter(step => step.id !== 'layers' && step.id !== 'reveal')
}

/* ------------------------------------------------------------- choices --- */

type Relative = { key: NumberKey; by: number; lower?: number; higher?: number }
/** Relative choices move the kind's default for this seed; Default removes the override. */
const RELATIVE: Record<string, Relative> = {
  land: { key: 'seaLevel', by: -0.08 },
  warmth: { key: 'warmth', by: 0.18 },
  moisture: { key: 'moisture', by: 0.2 },
  air: { key: 'airDensity', by: 0, lower: 0.35, higher: 1.9 },
  clouds: { key: 'cloudCover', by: 0, lower: 0.12, higher: 0.85 },
  storms: { key: 'storms', by: 0, lower: 0.5, higher: 2.2 },
  bands: { key: 'bands', by: 7 },
  contrast: { key: 'contrast', by: 0.3 },
  turbulence: { key: 'turbulence', by: 0, lower: 0.12, higher: 0.95 },
  intensity: { key: 'intensity', by: 0, lower: 0.45, higher: 2 },
  corona: { key: 'corona', by: 0, lower: 0, higher: 2 },
  tilt: { key: 'axisTilt', by: 0, lower: 2, higher: 48 },
}
/** Glacier ice levels; the kind's default is whichever it equals, if any. */
const ICE: Record<string, number> = { none: 0, some: 0.45, glacial: 1 }
const BANDS: Record<string, RingBand[]> = {
  0: [],
  1: [{ inner: 1.35, outer: 2.1, opacity: 0.7, color: '#c8b89a' }],
  2: [
    { inner: 1.35, outer: 2.1, opacity: 0.7, color: '#c8b89a' },
    { inner: 2.22, outer: 2.57, opacity: 0.45, color: '#a9a2a0' },
  ],
}

const round = (value: number, step: number) => Math.round(value / step) * step
function relativeValue(world: WorldDescription, id: string, option: 'lower' | 'higher') {
  const rule = RELATIVE[id]
  const fixed = rule[option]
  if (fixed !== undefined) return fixed
  const fallback = resolveWorld({ ...world, [rule.key]: undefined }).defaults[rule.key]
  const integer = rule.key === 'bands'
  const value = fallback + (option === 'higher' ? rule.by : -rule.by)
  return integer ? Math.round(value) : round(value, 0.01)
}
/** Keep a value inside its field's range. */
function clampField(world: WorldDescription, key: NumberKey, value: number) {
  const limits: Partial<Record<NumberKey, [number, number]>> = {
    seaLevel: [0.05, 0.75],
    warmth: [0.4, 1.3],
    moisture: [0.1, 0.9],
    bands: [4, 32],
    contrast: [0.5, 1.5],
  }
  const range = limits[key]
  return range ? Math.min(range[1], Math.max(range[0], value)) : value
}

/** Options of the kind and style choices for this world. */
export function optionsOf(world: WorldDescription, choice: Choice): Option[] {
  if (!('options' in choice)) return []
  if (choice.id === 'kind') return WORLD_KINDS.map(k => ({ id: k.id, label: k.label }))
  if (choice.id === 'style') return worldKind(world.kind)!.styles.map(s => ({ id: s.id, label: s.label }))
  return choice.options
}

/** The selected option of a choice, or undefined when the world holds a value no option names. */
export function selected(world: WorldDescription, choiceId: string): string | undefined {
  if (choiceId === 'kind') return world.kind
  if (choiceId === 'style') return world.style ?? worldKind(world.kind)!.styles[0].id
  if (choiceId === 'liquid') return world.liquid ?? resolveWorld(world).style.look.liquid
  if (choiceId === 'moons') return String(world.moons ?? resolveWorld(world).defaults.moons)
  if (choiceId === 'rings') {
    const rings = JSON.stringify(world.rings ?? [])
    return Object.keys(BANDS).find(id => JSON.stringify(BANDS[id]) === rings)
  }
  if (choiceId === 'ice') {
    const value = world.ice ?? resolveWorld(world).defaults.ice
    return Object.keys(ICE).find(id => ICE[id] === value)
  }
  const rule = RELATIVE[choiceId]
  if (!rule) return undefined
  const value = world[rule.key]
  if (value === undefined) return 'default'
  for (const option of ['lower', 'higher'] as const)
    if (clampField(world, rule.key, relativeValue(world, choiceId, option)) === value) return option
  return undefined
}

/** The world with one option of a choice applied. The result is a valid, normalised description. */
export function choose(world: WorldDescription, choiceId: string, optionId: string): WorldDescription {
  const next = structuredClone(world) as Record<string, unknown>
  if (choiceId === 'kind') return changeKindKeepingSeed(world, optionId as KindId)
  if (choiceId === 'style') {
    if (world.kind === 'star') delete next.colors
    const first = worldKind(world.kind)!.styles[0].id
    if (optionId === first) delete next.style
    else next.style = optionId
  } else if (choiceId === 'liquid') {
    const plain = resolveWorld({ ...world, liquid: undefined }).style.look.liquid
    if (optionId === plain) delete next.liquid
    else next.liquid = optionId
  } else if (choiceId === 'moons') {
    const n = Number(optionId)
    if (n === resolveWorld({ ...world, moons: undefined }).defaults.moons) delete next.moons
    else next.moons = n
  } else if (choiceId === 'rings') {
    if (optionId === '0') delete next.rings
    else next.rings = structuredClone(BANDS[optionId])
  } else if (choiceId === 'ice') {
    const value = ICE[optionId]
    if (value === resolveWorld({ ...world, ice: undefined }).defaults.ice) delete next.ice
    else next.ice = value
  } else {
    const rule = RELATIVE[choiceId]
    if (!rule) throw new Error(`Unknown choice ${choiceId}`)
    if (optionId === 'default') delete next[rule.key]
    else next[rule.key] = clampField(world, rule.key, relativeValue(world, choiceId, optionId as 'lower' | 'higher'))
  }
  return parseWorld(next)
}

/** A new kind keeps the seed and the overrides that still apply; relative choices fall back to the new default. */
function changeKindKeepingSeed(world: WorldDescription, kind: KindId) {
  if (kind === world.kind) return world
  const next = changeKind(world, kind) as Record<string, unknown>
  for (const rule of Object.values(RELATIVE)) if (rule.by !== 0) delete next[rule.key]
  delete next.style
  return parseWorld(next)
}

/* -------------------------------------------------------------- counts --- */

/** The count's range in the world format. */
export function countRange(key: CountKey): [number, number] {
  const field = NUMBER_FIELDS.find(f => f.key === key)!
  return [field.min, field.max]
}
/** The world's count, and the count its seed gives when nothing overrides it. */
export function countOf(world: WorldDescription, key: CountKey) {
  const seeded = resolveWorld({ ...world, [key]: undefined }).defaults[key]
  return { value: world[key] ?? seeded, seeded }
}
/** The world with a count set; the seed's own count removes the override, so such a world stays a default world. */
export function withCount(world: WorldDescription, key: CountKey, value: number): WorldDescription {
  const [min, max] = countRange(key)
  const n = Math.round(Math.min(max, Math.max(min, value)))
  const next = structuredClone(world) as Record<string, unknown>
  if (n === countOf(world, key).seeded) delete next[key]
  else next[key] = n
  return parseWorld(next)
}

/* ------------------------------------------------------------- address --- */

/** The world the front door starts from: the first kind with a seed nobody chose. */
export const firstWorld = (seed: number): WorldDescription => newWorld('continents', seed >>> 0)
export const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

export type WizardAddress = { step: StepId; world: WorldDescription }

/**
 * Where the page starts: the wizard when the address names a wizard step or
 * no world at all, otherwise the editor. No world, or a broken wizard world,
 * starts over from `seed` (a random one unless given).
 */
export function readWizard(search: string, seed = randomSeed()): WizardAddress | undefined {
  const q = new URLSearchParams(search)
  const step = q.get('wizard')
  const hasWorld = [...q.keys()].some(key => key !== 'wizard')
  if (step === null && hasWorld) return undefined
  let world = firstWorld(seed)
  if (q.has('kind'))
    try {
      world = worldFromParams(new URLSearchParams([...q].filter(([key]) => key !== 'wizard')))
    } catch {
      world = firstWorld(seed)
    }
  const steps = stepsFor(world)
  return { step: steps.find(s => s.id === step)?.id ?? 'seed', world }
}

export function wizardQuery(address: WizardAddress): URLSearchParams {
  const q = new URLSearchParams({ wizard: address.step })
  for (const [key, value] of worldToParams(address.world)) q.set(key, value)
  return q
}
