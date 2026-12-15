// Development tables for the editor. They are not part of the public package, so
// the lab reads them from the same build that `planetory` resolves to.
import type { PlanetFeature } from '../../dist/surface/features.js'
export type { PlanetFeature }
export type { PlanetGrade } from '../../dist/surface/planetGrade.js'
export { LOOK_PARAMETERS } from '../../dist/surface/lookTuning.js'

/**
 * Renderer features in the order a viewer lists them. All are on; in
 * development builds `?planetOff=<id>,...` (or `all`) switches them off when
 * the shaders are built.
 */
export const PLANET_FEATURES: readonly Readonly<{ id: PlanetFeature; group: string; label: string; description: string }>[] = [
  { id: 'erosion', group: 'Terrain', label: 'Carved mountain ranges', description: 'Downhill gullies, bare rock and snowy ridges.' },
  {
    id: 'crags',
    group: 'Terrain',
    label: 'Close-up ground detail',
    description: 'Finer ridges and forest clearings appear as you zoom in on medium and high.',
  },
  { id: 'rivers', group: 'Terrain', label: 'Rivers and lakes', description: 'Drainage, valley floors, wetlands and inland water.' },
  {
    id: 'relief',
    group: 'Terrain',
    label: 'Smooth relief light',
    description: 'Exact slopes of the height, softened on steep flanks and lifted on plains; ranges break into spurs.',
  },
  {
    id: 'ecotones',
    group: 'Terrain',
    label: 'Natural biome edges',
    description: 'Gradual biome transitions broken up by terrain, drainage and fine texture.',
  },
  {
    id: 'shadows',
    group: 'Terrain',
    label: 'Mountain shadows',
    description: 'Ranges block sunlight near the terminator (medium and high quality).',
  },
  { id: 'ocean', group: 'Water', label: 'Living oceans', description: 'Wind-shaped glints, currents, shelves and sea ice.' },
  {
    id: 'orbitsea',
    group: 'Water',
    label: 'Seas as seen from orbit',
    description: 'Shallow shelves, river plumes and blooms, with sandbanks and reefs on Medium and High. Requires living oceans.',
  },
  { id: 'air', group: 'Air', label: 'Scattering atmosphere', description: 'Prepared air light, twilight and a soft limb.' },
  { id: 'limbfix', group: 'Air', label: 'Smooth planet edge', description: 'Fades unresolved relief near the limb.' },
  { id: 'weather', group: 'Clouds', label: 'Simulated weather', description: 'Moving fronts, cyclones and cloud decks.' },
  {
    id: 'billows',
    group: 'Clouds',
    label: 'Close-up cloud light',
    description: 'Light catches finer billows on medium and high. Requires simulated weather and sculpted cloud light.',
  },
  {
    id: 'cloudlight',
    group: 'Clouds',
    label: 'Sculpted cloud light',
    description: 'Raised cloud tops and cast shadows, plus reflections on open water on High. Requires simulated weather.',
  },
  { id: 'gassim', group: 'Giants', label: 'Flowing gas bands', description: 'Prepared flow folds and mixes the cloud bands.' },
  {
    id: 'gasflow',
    group: 'Giants',
    label: 'Gas detail and storms',
    description: 'Fine streaks, storm interiors, collars and polar swirls.',
  },
  { id: 'gassharp', group: 'Giants', label: 'Sharp gas close up', description: 'Magnified pixels resolve the flowing bands themselves.' },
  { id: 'gaslive', group: 'Giants', label: 'Live gas weather', description: 'The flow keeps folding with shared time.' },
  { id: 'lookdev', group: 'Colour', label: 'Colour grade', description: 'Per-style land, ocean and light grading.' },
  {
    id: 'night',
    group: 'Colour',
    label: 'Night lights',
    description: 'Auroras, city lights, lava, lightning, glowing shallows and a giant’s heat glow. Off hides them all.',
  },
  {
    id: 'temporal',
    group: 'Output',
    label: 'Temporal sharpening',
    description: 'Jitters the reduced-density sky and accumulates it into a native-resolution picture over a few frames.',
  },
]
