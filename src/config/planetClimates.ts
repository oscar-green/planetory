/** A solid generator family. It sets ranges when a body is created; the resolved values are stored in the body. */
export type PlanetFamily = 'continental' | 'monsoon' | 'cold-steppe' | 'island' | 'alien'
/** Supported solid generator families and their preset ranges. */
export const PLANET_FAMILIES = {
  continental: { label: 'Continents · mixed climate', sea: [0.44, 0.53], scale: [2.0, 3.9], warmth: [0.85, 1.04], wetness: [0.43, 0.66] },
  monsoon: { label: 'Monsoon · warm and lush', sea: [0.42, 0.53], scale: [2.6, 4.3], warmth: [1.0, 1.13], wetness: [0.64, 0.8] },
  'cold-steppe': {
    label: 'Cold steppe · ice and dry plains',
    sea: [0.38, 0.49],
    scale: [2.1, 4.0],
    warmth: [0.61, 0.78],
    wetness: [0.3, 0.53],
  },
  island: { label: 'Ocean islands · fragmented coasts', sea: [0.51, 0.56], scale: [4.2, 6.6], warmth: [0.89, 1.08], wetness: [0.56, 0.78] },
  alien: { label: 'Alien biosphere · unusual palette', sea: [0.4, 0.54], scale: [2.2, 5.0], warmth: [0.76, 1.07], wetness: [0.4, 0.73] },
} as const
/** Hex colours for land biomes and ocean. */
export type BiomePalette = Readonly<{
  desert: string
  grass: string
  forest: string
  jungle: string
  tundra: string
  rock: string
  snow: string
  ocean: string
}>
/** Available solid biome palettes grouped by generator family. */
export const PLANET_PALETTES: Readonly<Record<PlanetFamily, readonly BiomePalette[]>> = {
  continental: [
    {
      desert: '#bfa473',
      grass: '#88915d',
      forest: '#3b6242',
      jungle: '#244d38',
      tundra: '#9b9d88',
      rock: '#8b8378',
      snow: '#e9eee9',
      ocean: '#1b5979',
    },
    {
      desert: '#bc8a55',
      grass: '#879363',
      forest: '#476044',
      jungle: '#284b39',
      tundra: '#aaa28b',
      rock: '#928376',
      snow: '#e6eee9',
      ocean: '#206876',
    },
  ],
  monsoon: [
    {
      desert: '#c7a36c',
      grass: '#8c995d',
      forest: '#4c713e',
      jungle: '#244a35',
      tundra: '#9d9b81',
      rock: '#81786c',
      snow: '#e6e9df',
      ocean: '#196a78',
    },
  ],
  'cold-steppe': [
    {
      desert: '#a57b58',
      grass: '#8d9376',
      forest: '#4e6257',
      jungle: '#385b4c',
      tundra: '#a6a398',
      rock: '#867c74',
      snow: '#e3edf0',
      ocean: '#284c69',
    },
  ],
  island: [
    {
      desert: '#d1b880',
      grass: '#97a166',
      forest: '#467546',
      jungle: '#275b3d',
      tundra: '#a7aa8a',
      rock: '#7d8179',
      snow: '#e9eee5',
      ocean: '#13677e',
    },
  ],
  alien: [
    {
      desert: '#bb885e',
      grass: '#99758d',
      forest: '#665174',
      jungle: '#44395e',
      tundra: '#b3aaa4',
      rock: '#807f82',
      snow: '#e6e4ef',
      ocean: '#244b5d',
    },
    {
      desert: '#ac9762',
      grass: '#8fa68b',
      forest: '#3f807d',
      jungle: '#27585b',
      tundra: '#babaa1',
      rock: '#897b6e',
      snow: '#ebe6d8',
      ocean: '#2b344e',
    },
  ],
}
