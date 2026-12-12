import { isGasBody, type PlanetBody, type StarBody } from './generator/body.js'
import type { PlanetFamily } from './config/planetClimates.js'
import { GAS_PALETTES, type GasPalette } from './config/gasGiants.js'
import { air, type PlanetAir } from './surface/airTables.js'
import { gasAir } from './surface/atmosphere.js'
import { night, NO_NIGHT, type PlanetNight } from './surface/nightSide.js'
import { EARTHLIKE, grade, type PlanetGrade } from './surface/planetGrade.js'
import type { PlanetStyle } from './surface/style.js'
import { climateLook, DEFAULT_LOOK, look, type GasLook, type PlanetLook } from './surface/worldLooks.js'

type Range = readonly [number, number]

/** A starting point within a kind: how it is dressed, and optionally its climate. */
export type KindStyle = Readonly<{
  id: string
  label: string
  /** Fixed look; when absent the look follows the world's climate. */
  look?: PlanetLook
  night: PlanetNight
  grade: PlanetGrade
  air: PlanetAir
  gas?: GasLook
  star?: Pick<StarBody, 'color' | 'intensity' | 'corona' | 'rays'>
  /** Gas palette the giant starts from. */
  palette?: GasPalette
  /** Index into the family's land palettes; otherwise the seed chooses. */
  landPalette?: number
  /** Climate ranges the seed picks from; otherwise the family's. */
  climate?: Readonly<{ sea?: Range; warmth?: Range; moisture?: Range }>
}>

/** A kind's ID, label, body family and starting styles. */
export type WorldKind = Readonly<{
  id: KindId
  label: string
  description: string
  body: 'solid' | 'gas' | 'star'
  /** Generator family for solid kinds. */
  family?: PlanetFamily
  styles: readonly KindStyle[]
}>

const AIR = {
  temperate: air([0.28, 0.55, 1], [1, 0.48, 0.2], 1),
  humid: air([0.3, 0.62, 1], [1, 0.52, 0.24], 1.2),
  cold: air([0.45, 0.68, 1], [1, 0.62, 0.42], 0.8),
  islands: air([0.26, 0.66, 1], [1, 0.5, 0.26], 1.2),
  alien: air([0.62, 0.42, 1], [1, 0.42, 0.5], 1, 0.022, 'alien'),
  violet: air([0.7, 0.46, 1], [1, 0.4, 0.56], 1.05, 0.022, 'alien'),
  dusty: air([1, 0.66, 0.4], [0.42, 0.62, 1], 0.6, 0.018, 'dust'),
  storm: air([0.24, 0.7, 1], [1, 0.5, 0.28], 1.3, 0.026),
  thin: air([0.32, 0.9, 0.78], [1, 0.58, 0.4], 0.55, 0.016),
}

const GRADE = {
  earthlike: EARTHLIKE,
  // Lush and humid: deeper greens.
  lush: grade({ chroma: 0.8, olive: 0.18 }),
  // Khaki steppe under a pale cold sun.
  steppe: grade({ chroma: 0.62, olive: 0.35, tint: [0.98, 1, 1.03], coldShadow: 0.9 }),
  // Sunny islands keep brighter, more turquoise shelves.
  sunny: grade({ chroma: 0.78, ocean: [0.9, 0.95] }),
  // Alien biospheres keep their hue; no olive rotation.
  alien: grade({ chroma: 0.8, olive: 0, tint: [1.0, 0.97, 1.03], ochre: 0 }),
  // Plum and mauve rather than candy purple; orange biomes lean toward rust.
  violet: grade({ chroma: 0.8, olive: -0.12, tint: [1.02, 0.96, 1.04], fill: [0.9, 0.75, 1.15], ochre: 0, harmony: [-0.55, 0.38] }),
  // Rust and ochre, hard contrast, warm dusty light.
  scorched: grade({ chroma: 1.12, contrast: 1.35, olive: 0, tint: [1.12, 0.95, 0.8], fill: [1.05, 0.9, 0.85], coldShadow: 0, ochre: 0 }),
  // Grey-green islands under storm light; steel-blue sea.
  storm: grade({ chroma: 0.62, contrast: 1.15, tint: [0.96, 1, 1.04], ocean: [0.85, 0.7], exposure: 0.95 }),
  // Cold, dark and dim: teal-grey lichens, black sea.
  dark: grade({
    chroma: 0.55,
    contrast: 1.2,
    olive: 0.1,
    tint: [0.92, 1, 1.0],
    ocean: [0.7, 0.6],
    fill: [0.7, 0.95, 1.05],
    exposure: 0.8,
    ochre: 0,
  }),
  // Bright snow with strong blue shadows, khaki ground.
  glacial: grade({ chroma: 0.6, olive: 0.35, tint: [0.97, 1, 1.04], coldShadow: 1 }),
}

const GAS: Record<'banded' | 'ice' | 'hazy' | 'hot', GasLook> = {
  banded: { turbulence: 1, ice: 0, thermal: 0 },
  // Ice giants: soft, hazy and nearly featureless.
  ice: { turbulence: 0.35, ice: 0.75, thermal: 0 },
  hazy: { turbulence: 0.6, ice: 0.35, thermal: 0 },
  // Hot giants glow on their night side.
  hot: { turbulence: 1, ice: 0, thermal: 1 },
}

const gasStyle = (id: string, label: string, palette: GasPalette, gas: GasLook): KindStyle =>
  Object.freeze({ id, label, palette, gas, night: night({}), grade: EARTHLIKE, air: gasAir(GAS_PALETTES[palette].colors) })

const starStyle = (id: string, label: string, color: string, intensity: number, corona: number): KindStyle => ({
  id,
  label,
  star: { color, intensity, corona, rays: 0.2 },
  night: NO_NIGHT,
  grade: EARTHLIKE,
  air: air([1, 1, 1], [1, 1, 1], 0),
})

/**
 * The supported kinds and their starting styles. Use these for menus rather than maintaining
 * another list.
 */
export const WORLD_KINDS = [
  {
    id: 'continents',
    label: 'Continents',
    description: 'Temperate continents with a mixed climate.',
    body: 'solid',
    family: 'continental',
    styles: [
      { id: 'wild', label: 'Uninhabited', night: NO_NIGHT, grade: GRADE.earthlike, air: AIR.temperate },
      { id: 'lit', label: 'Cities', night: night({ cities: 1 }), grade: GRADE.earthlike, air: AIR.temperate },
    ],
  },
  {
    id: 'monsoon',
    label: 'Monsoon',
    description: 'Warm, wet and lush, with heavy storms.',
    body: 'solid',
    family: 'monsoon',
    styles: [{ id: 'lush', label: 'Lush', night: NO_NIGHT, grade: GRADE.lush, air: AIR.humid }],
  },
  {
    id: 'steppe',
    label: 'Cold steppe',
    description: 'Ice caps over dry, cold plains.',
    body: 'solid',
    family: 'cold-steppe',
    styles: [{ id: 'khaki', label: 'Khaki', night: NO_NIGHT, grade: GRADE.steppe, air: AIR.cold }],
  },
  {
    id: 'islands',
    label: 'Ocean islands',
    description: 'Mostly sea, with fragmented coasts.',
    body: 'solid',
    family: 'island',
    styles: [
      { id: 'sunny', label: 'Sunny', night: NO_NIGHT, grade: GRADE.sunny, air: AIR.islands },
      {
        id: 'stormy',
        label: 'Stormy',
        look: look({ storminess: 1.7 }),
        night: night({ cities: 0.7 }),
        grade: GRADE.storm,
        air: AIR.storm,
        climate: { sea: [0.56, 0.62], warmth: [1.06, 1.14], moisture: [0.64, 0.74] },
      },
    ],
  },
  {
    id: 'alien',
    label: 'Alien biosphere',
    description: 'Vegetation in unearthly colours.',
    body: 'solid',
    family: 'alien',
    styles: [
      {
        id: 'teal',
        label: 'Teal',
        night: night({ shallowsStrength: 0.8 }),
        grade: GRADE.alien,
        air: AIR.alien,
        landPalette: 1,
      },
      {
        id: 'violet',
        label: 'Violet',
        look: look({ cloudTint: [0.98, 0.93, 1] }),
        night: night({ shallows: [0.15, 0.95, 0.9], shallowsStrength: 1 }),
        grade: GRADE.violet,
        air: AIR.violet,
        landPalette: 0,
      },
    ],
  },
  {
    id: 'desert',
    label: 'Hot desert',
    description: 'Dust storms, tar basins and volcanoes feeding lava rivers and molten seas.',
    body: 'solid',
    family: 'continental',
    styles: [
      {
        id: 'tar',
        label: 'Tar and lava',
        look: look({ liquid: 'tar', cloudTint: [1, 0.86, 0.7], cloudAmount: 0.45, dust: 0.8, vegetation: 0, desert: 1 }),
        night: night({ lava: 1 }),
        grade: GRADE.scorched,
        air: AIR.dusty,
        landPalette: 1,
        climate: { sea: [0.22, 0.3], warmth: [1.2, 1.3], moisture: [0.12, 0.2] },
      },
    ],
  },
  {
    id: 'ice',
    label: 'Ice world',
    description: 'Glaciers, crevasses and frozen seas.',
    body: 'solid',
    family: 'cold-steppe',
    styles: [
      {
        id: 'glacier',
        label: 'Glacier',
        look: look({ glacial: 1 }),
        night: NO_NIGHT,
        grade: GRADE.glacial,
        air: AIR.cold,
        climate: { sea: [0.36, 0.44], warmth: [0.5, 0.6], moisture: [0.36, 0.46] },
      },
    ],
  },
  {
    id: 'dark',
    label: 'Dark cold world',
    description: 'Dim, dry and cold, under sulphur haze.',
    body: 'solid',
    family: 'alien',
    styles: [
      {
        id: 'sulphur',
        label: 'Sulphur haze',
        look: look({ cloudTint: [0.95, 0.94, 0.72], glacial: 0.7 }),
        night: night({ shallows: [0.62, 0.9, 0.42], shallowsStrength: 0.75 }),
        grade: GRADE.dark,
        air: AIR.thin,
        landPalette: 1,
        climate: { sea: [0.22, 0.3], warmth: [0.7, 0.8], moisture: [0.15, 0.25] },
      },
    ],
  },
  {
    id: 'giant',
    label: 'Banded giant',
    description: 'Gas giant with storms and folded bands.',
    body: 'gas',
    styles: [
      gasStyle('teal', 'Teal and copper', 'lagoon', GAS.banded),
      gasStyle('violet', 'Violet and peach', 'amethyst', GAS.banded),
      gasStyle('emerald', 'Emerald and ivory', 'jade', GAS.banded),
    ],
  },
  {
    id: 'ice-giant',
    label: 'Ice giant',
    description: 'Soft, hazy gas giant with faint bands.',
    body: 'gas',
    styles: [gasStyle('blue', 'Blue and pearl', 'cobalt', GAS.ice), gasStyle('slate', 'Slate and rose', 'pearl', GAS.hazy)],
  },
  {
    id: 'hot-giant',
    label: 'Hot giant',
    description: 'Gas giant glowing on its night side.',
    body: 'gas',
    styles: [gasStyle('burgundy', 'Burgundy and gold', 'ember', GAS.hot)],
  },
  {
    id: 'star',
    label: 'Star',
    description: 'A glowing surface of churning plasma surrounded by a luminous corona.',
    body: 'star',
    styles: [
      starStyle('solar', 'Solar', '#ffac42', 1, 1),
      starStyle('red', 'Red', '#ff4726', 0.85, 0.75),
      starStyle('white', 'White', '#fff6e6', 1.15, 0.9),
      starStyle('blue', 'Blue', '#66afff', 1.3, 1.25),
    ],
  },
] as const satisfies readonly (Omit<WorldKind, 'id' | 'styles'> & { id: string; styles: readonly KindStyle[] })[]

/** A supported authoring kind ID. Use `WORLD_KINDS` to present choices. */
export type KindId = (typeof WORLD_KINDS)[number]['id']

/** Find a kind by string ID; returns undefined for unknown IDs. */
export function worldKind(id: string): WorldKind | undefined {
  return (WORLD_KINDS as readonly WorldKind[]).find(kind => kind.id === id)
}

/** Select a kind's named style, falling back to its first style. */
export function kindStyle(kind: WorldKind, style?: string): KindStyle {
  return kind.styles.find(s => s.id === style) ?? kind.styles[0]
}

const FAMILY_KINDS: Record<PlanetFamily, KindId> = {
  continental: 'continents',
  monsoon: 'monsoon',
  'cold-steppe': 'steppe',
  island: 'islands',
  alien: 'alien',
}

/** A kind style applied to a body: a style without its own look follows the body's climate. */
export function styleFor(body: PlanetBody | StarBody, style: KindStyle): PlanetStyle {
  return {
    look: style.look ?? ('terrain' in body ? climateLook(body) : DEFAULT_LOOK),
    night: style.night,
    grade: style.grade,
    air: 'bands' in body ? gasAir(body.palette) : style.air,
    gas: style.gas ?? GAS.banded,
  }
}

/**
 * The plain style of any body: its family's first style, or for a gas giant the
 * style of the palette it was created with.
 */
export function defaultPlanetStyle(body: PlanetBody): PlanetStyle {
  if (!isGasBody(body)) return styleFor(body, kindStyle(worldKind(FAMILY_KINDS[body.family])!))
  for (const kind of WORLD_KINDS as readonly WorldKind[])
    for (const style of kind.styles)
      if (style.palette && GAS_PALETTES[style.palette].colors.every((colour, index) => colour === body.palette[index]))
        return styleFor(body, style)
  return styleFor(body, kindStyle(worldKind('giant')!))
}
