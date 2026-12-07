import type { StepId } from './steps.js'

/*
 * "How it works": for each step, the techniques the package uses to build
 * that layer of the real planet (not the wizard's illustrations), named so a
 * reader can look them up. Short on purpose: an introduction, not a paper.
 */

/** A technique's name and what it does here. */
export type Technique = [name: string, text: string]
export type Tech = { intro: string; techniques: Technique[] }

const AXIS: Technique = [
  'Rotation matrices',
  'The pose is three rotations multiplied together: spin about the axis, the tilt, then the direction the tilt leans. The spin angle is a start phase plus time × rate, so every viewer computes the same pose from the shared clock.',
]

const SEED: Tech = {
  intro:
    'Nothing is stored but the kind and the seed. A kind is a set of ranges; the seed picks each setting inside them. Every layer is recomputed from those, the same on every device.',
  techniques: [
    [
      'Integer hash',
      'Grid coordinates and the seed are scrambled by a few multiply, shift and xor steps into a number that looks random but always repeats. No generator state is kept, so any point can be computed alone, in any order.',
    ],
    [
      'Named random streams',
      'Each feature (terrain, climate, clouds, moons) hashes the seed with its own label to get a private seed. Changing one feature never reshuffles another.',
    ],
    [
      'Value noise',
      'Hashed values sit on the corners of a 3D lattice and are blended with a quintic fade curve. Sampling in 3D at points of the sphere leaves no seam and no pinching at the poles.',
    ],
    [
      'Fractal Brownian motion (fBm)',
      'Several octaves of that noise are summed, each about twice as fine and half as strong, which gives detail at every scale. Most layers start from it.',
    ],
  ],
}

const SOLID: Partial<Record<StepId, Tech>> = {
  seed: SEED,
  plates: {
    intro:
      'A static take on "Procedural Tectonic Planets" (Cortial et al., 2019): plate motion is read off once and never simulated through time.',
    techniques: [
      [
        'Spherical Voronoi cells',
        'Plate centres are scattered over the sphere, rejecting any that land too close to another. Every point belongs to its nearest centre. Centres come in a fixed seeded order, so a smaller count keeps the first plates of a larger one.',
      ],
      ['Domain warping', 'Each point is first pushed sideways by smooth noise, so plate edges wander instead of running as straight arcs.'],
      [
        'Euler poles',
        'A rigid plate on a sphere can only rotate about an axis through the centre. Each plate gets a seeded axis and speed; the difference of two plates’ velocities at their shared edge says whether they collide, part or slide past.',
      ],
      [
        'Boundary landforms',
        'Colliding continents raise a mountain belt with foothills. Ocean crust sinking under another plate digs a trench and lifts a coastal range or an island arc. Parting plates leave mid-ocean ridges and rift valleys.',
      ],
    ],
  },
  terrain: {
    intro: 'Height is measured once on a coarse 256 × 128 grid to plan the world, then evaluated for every texel of a 1024 × 512 map.',
    techniques: [
      [
        'Warped fBm',
        'Continents are fractal noise sampled at warped positions, added to each plate’s crust type: continental crust sits high, oceanic low.',
      ],
      [
        'Ridged multifractal (Musgrave)',
        'Noise folded as 1 − |n| and squared gives sharp crests and broad valleys. Each octave is scaled by the one before, so fine detail gathers on the ridges. It runs only along mountain belts and island arcs.',
      ],
      [
        'Coastal detail',
        'Extra noise at several scales is added near the shore only. It cuts bays, peninsulas and small islands, and fjords on cold or mountainous coasts.',
      ],
      [
        'Sea level as a quantile',
        'The sea level setting gives a target share of land. The coast is then put at the height that exactly that share of the surface, weighted by area, lies above.',
      ],
      [
        'Hypsometric curve',
        'Raw relief is remapped so heights are spread as on a real planet: mostly lowland with a few high crests, and a sea floor with a shallow shelf, a steep shelf break and a deep abyss.',
      ],
    ],
  },
  climate: {
    intro: 'Climate is a set of rules, not a simulation: each point gets a temperature and a moisture, and those pick its biome.',
    techniques: [
      [
        'Temperature',
        'It falls from the equator to the poles and with altitude (a lapse rate), plus a little noise so the bands are not ruler-straight.',
      ],
      [
        'Prevailing winds',
        'Three belts per hemisphere, as on Earth: trade winds up to 30°, westerlies up to 60°, polar easterlies beyond.',
      ],
      [
        'Rain shadows',
        'For every cell a parcel of air is followed along the wind from nine steps upwind. It picks up moisture over sea and rains it out where the ground rises (orographic rain), so the lee side of a range is dry. A wet equatorial belt and dry subtropics are added on top.',
      ],
      [
        'Biome weights',
        'Smoothstep thresholds on temperature, moisture, altitude and ruggedness give a blend of seven biomes: desert, grass, forest, jungle, tundra, rock and snow, much like a Whittaker diagram. Blending weights, not picking one class, keeps borders soft.',
      ],
    ],
  },
  water: {
    intro: 'Rivers are derived from the finished height map with standard grid hydrology, in a worker.',
    techniques: [
      [
        'Priority-flood (Barnes et al., 2014)',
        'Cells are visited lowest first, starting from the coast, with a priority queue. A cell lower than the one it was reached from is raised to that level. Afterwards every cell has a downhill path to the sea, and the filled-in depth marks the lakes.',
      ],
      [
        'D8 flow routing',
        'Each cell drains to the steepest of its eight neighbours. Rain is passed downstream and summed (flow accumulation). Cells that carry enough become rivers, which is why they join into trees.',
      ],
      [
        'Stream power erosion (Braun and Willett, 2013)',
        'Erosion grows with the water a channel carries and with its slope. A few implicit steps of that law carve valleys along the rivers.',
      ],
      [
        'Sun glint (Cox and Munk, 1954)',
        'Open water mirrors the sun in a patch whose size follows measured wave-slope statistics for the local wind: calm water gives a small bright glint, rough water a wide dim one.',
      ],
    ],
  },
  light: {
    intro: 'Orientation and sunlight are plain geometry, with no simulation behind them.',
    techniques: [
      AXIS,
      [
        'Bump mapping',
        'The planet is a smooth sphere. Slopes of the height map tilt the normal used for lighting, and that alone makes the relief visible.',
      ],
      [
        'Horizon mapping (Max, 1988)',
        'For each texel the height of the horizon is baked in eight compass directions. A point is in shadow when the sun is below its horizon, so mountains cast long shadows at dawn and dusk without tracing rays.',
      ],
    ],
  },
  air: {
    intro:
      'The sky follows the physically based models of Bruneton and Neyret (2008) and Hillaire (2020), with heights exaggerated so the limb reads from orbit.',
    techniques: [
      [
        'Rayleigh and Mie scattering',
        'Air molecules scatter short wavelengths most (Rayleigh): a blue sky and red sunsets. Larger haze particles scatter every colour, mostly forward (Mie, with a Henyey-Greenstein phase function). An ozone-like layer absorbs.',
      ],
      [
        'Optical depth',
        'Density falls off exponentially with height. Light is dimmed by exp(−density summed along its path), the Beer-Lambert law, found by marching along the ray with the planet’s own shadow included.',
      ],
      [
        'Lookup tables',
        'Those integrals are too slow per pixel, so a worker precomputes them. The camera is orthographic, so three numbers identify any view ray; they index a small 3D table and each pixel pays one fetch.',
      ],
      ['Multiple scattering', 'Light scattered more than once is approximated by one uniform (isotropic) term and is not traced.'],
    ],
  },
  weather: {
    intro:
      'Clouds are a seeded pattern carried by a wind field on the GPU, into a cube map of 384 × 384 texels per face, which has no pinching at the poles.',
    techniques: [
      [
        'Divergence-free wind',
        'Wind is built from parts that each have zero divergence: rotation about the axis in latitude belts (jets), the curl of a noise field (eddies, known as curl noise) and rotation about each storm centre. Air never piles up or thins out.',
      ],
      [
        'Backward tracing',
        'No simulation is stepped. Each texel is traced backwards along the wind to where its air came from and the pattern is sampled there (semi-Lagrangian advection). Weather is then a pure function of time: anyone joining late sees the same sky.',
      ],
      [
        'Flow-map cross-fade',
        'Carried for too long, a pattern smears into streaks. Two copies restart half a cycle apart and fade into each other, so the cloud always looks freshly formed.',
      ],
      [
        'Sources and coverage',
        'Fronts, the comma-shaped tails of lows and convective clusters are added to the pattern; clear subtropics are subtracted. Cloud shows where the result passes a threshold set by the cover.',
      ],
    ],
  },
  orbit: {
    intro: 'Moons and rings are simple geometry around the planet, laid out from seeded random streams.',
    techniques: [
      [
        'Seeded layout',
        'A linear congruential generator, seeded per feature, draws each moon’s orbit, size, speed and phase in a fixed order, so the first moon is the same whether or not there is a second. Moons keep clear of the rings and of each other.',
      ],
      ['Circular orbits', 'Each moon circles in the plane of the equator: its angle is a start phase plus time × speed.'],
      [
        'Ring texture',
        'A ring is a flat annulus coloured by a texture that varies only along the radius, with seeded gaps and fine ringlets. Mipmaps keep the ringlets from shimmering far away.',
      ],
      [
        'Analytic shadows',
        'No shadow map is used. For each pixel a ray toward the sun is tested exactly against the spheres of the planet and moons and the plane of the rings. Shadows stay sharp at any zoom, and the rings’ shadow shows their real gaps.',
      ],
    ],
  },
  layers: {
    intro: 'How the layers become one picture.',
    techniques: [
      [
        'Worker and field',
        'Generation runs off the main thread in a web worker. Its result is one 1024 × 512 texture in equirectangular projection (longitude across, latitude up) that holds height, moisture, ridges and biome colour.',
      ],
      [
        'One fragment shader',
        'The planet is a sphere drawn by a shader that reads that texture for every pixel and layers ocean, land detail, cloud, shadows and air over it.',
      ],
      [
        'Per-pixel detail',
        'Up close the texture runs out of resolution, so the shader adds further noise octaves itself. Each octave fades out before it gets smaller than a pixel, which prevents shimmer (band-limiting).',
      ],
      [
        'Canonical and cosmetic',
        'Coasts and biomes come only from the saved field and never change with quality. Everything drawn over it is cosmetic.',
      ],
    ],
  },
}

const GAS: Partial<Record<StepId, Tech>> = {
  seed: SEED,
  bands: {
    intro: 'A gas giant is drawn from one map of cloud colour, baked on the GPU before the planet appears.',
    techniques: [
      [
        'Zonal jets',
        'East-west wind speed is a sum of two cosine waves in latitude, and the band count sets their frequency. The colour belts use the same waves, so each band sits on a jet.',
      ],
      [
        'Colour ramps in Oklab',
        'Band colours are a Catmull-Rom spline through four palette colours in the Oklab colour space, where equal steps look equal. Blends stay clean instead of muddy, with no flat plateau at a palette stop.',
      ],
      [
        'Baked texture',
        'The finished clouds are stored as one mipmapped texture, so drawing the planet costs one texture lookup per pixel.',
      ],
    ],
  },
  flow: {
    intro: 'The bands are folded by really moving the gas along a wind field, an idea from S. Cameron’s "gaseous-giganticus".',
    techniques: [
      [
        'Stream function',
        'One scalar field holds the jets, noise eddies and storms. The wind is its curl on the sphere, which has no divergence by construction (curl noise).',
      ],
      [
        'Origin map',
        'For every texel a short backward step along the wind finds where its gas was a moment ago (semi-Lagrangian advection, midpoint rule). Composing many such steps maps each texel to its origin, and the colours are looked up there once.',
      ],
      [
        'Chaotic mixing',
        'A steady wind only shears gas along fixed streamlines. Switching between a few wind fields during the run stretches and folds it, which makes the curls and filaments.',
      ],
      [
        'Flow-map streaks',
        'Fine streaks slide along the jets while the planet is shown. Two copies half a cycle apart are cross-faded, so the texture never stretches without end.',
      ],
    ],
  },
  storms: {
    intro: 'Storms are saved with the world: each has a place, a size and a twist.',
    techniques: [
      [
        'Seeded by index',
        'A storm depends only on the seed and its own index, so another count keeps the storms both counts share. The first is the major vortex; the others sit in separate latitude belts.',
      ],
      [
        'Shielded vortices',
        'Each storm adds a vortex to the stream function and masks the background flow under it. The jets go around the storm; inside, it spins.',
      ],
      [
        'Spiral arms',
        'Two arms of dye start across the core. The centre turns faster than the rim (differential rotation), which winds them into a spiral.',
      ],
      ['Polar caps', 'Each pole gets a seeded cluster of cyclones, as Juno saw on Jupiter, or a hexagonal jet as on Saturn.'],
    ],
  },
  light: {
    intro: 'The cloud bands follow the equator. Changing the tilt turns the bands and poles together.',
    techniques: [
      AXIS,
      ['Equatorial plane', 'The equator lies perpendicular to the spin axis. The cloud bands stay at their latitudes as the planet tilts.'],
      ['Day and night', 'The angle between the surface normal and the direction to the sun determines which side receives direct light.'],
    ],
  },
  orbit: SOLID.orbit,
  layers: {
    intro: 'How the layers become one picture.',
    techniques: [
      [
        'Wind, origins, colour',
        'Three GPU stages run before the planet appears: build the wind, trace every texel back to where its gas came from, then colour the clouds at those origins into one texture.',
      ],
      [
        'One fragment shader',
        'The planet is a sphere drawn by a shader that reads that texture and adds fine streaks, storm interiors, polar caps, ring and moon shadows and air.',
      ],
      [
        'Canonical and cosmetic',
        'Bands and storms come from the saved world. Fine detail is cosmetic and may differ between quality settings; the weather itself does not.',
      ],
    ],
  },
}

/** The technical notes for a step of a solid or gas world; the reveal has none. */
export function techFor(step: StepId, body: 'solid' | 'gas'): Tech | undefined {
  return (body === 'gas' ? GAS : SOLID)[step]
}
