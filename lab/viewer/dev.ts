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
  { id: 'rivers', group: 'Terrain', label: 'Rivers and lakes', description: 'Drainage, valley floors, wetlands and inland water.' },
  {
    id: 'shadows',
    group: 'Terrain',
    label: 'Mountain shadows',
    description: 'Ranges block sunlight near the terminator (medium and high quality).',
  },
  { id: 'ocean', group: 'Water', label: 'Living oceans', description: 'Wind-shaped glints, currents, shelves and sea ice.' },
  { id: 'air', group: 'Air', label: 'Scattering atmosphere', description: 'Prepared air light, twilight and a soft limb.' },
  { id: 'limbfix', group: 'Air', label: 'Smooth planet edge', description: 'Fades unresolved relief near the limb.' },
  { id: 'weather', group: 'Clouds', label: 'Simulated weather', description: 'Moving fronts, cyclones and cloud decks.' },
  {
    id: 'cloudlight',
    group: 'Clouds',
    label: 'Sculpted cloud light',
    description: 'Raised cloud tops, billows and cast shadows; needs weather.',
  },
  {
    id: 'cloudshape',
    group: 'Clouds',
    label: 'Cumulus and self-shadowing',
    description: 'Puffy domes, thickness-graded opacity, tops shaded toward the sun, per-puff shadows; less smear. Needs sculpted light.',
  },
  {
    id: 'cirrus',
    group: 'Clouds',
    label: 'Cirrus veil',
    description: 'A thin, fibrous high layer round large systems; needs sculpted light.',
  },
  {
    id: 'cloudfine',
    group: 'Clouds',
    label: 'Fine cumulus (high)',
    description: 'Third dome octave, longer sun march and per-puff shadows on high; off costs about what the old clouds did.',
  },
  { id: 'gassim', group: 'Giants', label: 'Flowing gas bands', description: 'Prepared flow folds and mixes the cloud bands.' },
  {
    id: 'gasflow',
    group: 'Giants',
    label: 'Gas detail and storms',
    description: 'Fine streaks, storm interiors, collars and polar swirls.',
  },
  { id: 'lookdev', group: 'Colour', label: 'Colour grade', description: 'Per-style land, ocean and light grading.' },
  {
    id: 'night',
    group: 'Colour',
    label: 'Night-side light',
    description: 'Shows any city lights, lightning, lava, glowing shallows or heat glow the world has.',
  },
]
