import type { StepId } from './steps.js'

/*
 * "How it works": for each step, the techniques the package uses to build
 * that layer of the real planet (not the wizard's illustrations), named so a
 * reader can look them up. Short on purpose: an introduction, not a paper.
 */

/**
 * A technique's name and what it does here. The text and a step's intro may
 * link a term or a source as `[label](https://…)`; `techParts` splits them.
 */
export type Technique = [name: string, text: string]
export type Tech = { intro?: string; techniques: Technique[] }

/** Text with its `[label](url)` links taken out: plain runs and [label, url] pairs, in order. */
export function techParts(text: string): (string | [label: string, url: string])[] {
  const parts: (string | [string, string])[] = []
  let end = 0
  // A URL may hold one level of brackets, as Wikipedia's titles do.
  for (const match of text.matchAll(/\[([^\]]+)\]\((https:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g)) {
    if (match.index > end) parts.push(text.slice(end, match.index))
    parts.push([match[1], match[2]])
    end = match.index + match[0].length
  }
  if (end < text.length) parts.push(text.slice(end))
  return parts
}

/** Wikipedia's article on a subject. */
const W = (title: string) => `https://en.wikipedia.org/wiki/${title}`
const DOI = (id: string) => `https://doi.org/${id}`
const SEMI_LAGRANGIAN = W('Semi-Lagrangian_scheme')
const CURL_NOISE = 'https://www.cs.ubc.ca/~rbridson/docs/bridson-siggraph2007-curlnoise.pdf'
const FLOW_MAP = 'https://catlikecoding.com/unity/tutorials/flow/texture-distortion/'

const AXIS: Technique = [
  'Rotation matrices',
  `The pose is three [rotation matrices](${W('Rotation_matrix')}) multiplied together: spin about the axis, the [tilt](${W('Axial_tilt')}), then the direction the tilt leans. The spin angle is a start phase plus time × rate, so every viewer computes the same pose from the shared clock.`,
]

const SEED: Tech = {
  techniques: [
    [
      'Integer hash',
      `Grid coordinates and the seed are scrambled by a few multiply, shift and xor steps into a number that looks random but always repeats (an integer [hash function](${W('Hash_function')})). No generator state is kept, so any point can be computed alone, in any order.`,
    ],
    [
      'Named random streams',
      `Each feature (terrain, climate, clouds, storms) hashes the seed with its own label to get a private seed: an [FNV-1a](${W('Fowler%E2%80%93Noll%E2%80%93Vo_hash_function')}) pass over the label, then the [lowbias32](https://github.com/skeeto/hash-prospector) mixer. Changing one feature never reshuffles another.`,
    ],
    [
      'Value noise',
      `Hashed values sit on the corners of a 3D lattice ([value noise](${W('Value_noise')})) and are blended with a quintic fade curve ([smootherstep](${W('Smoothstep')})). Sampling in 3D at points of the sphere leaves no seam and no pinching at the poles.`,
    ],
    [
      'Fractal Brownian motion (fBm)',
      `Several octaves of that noise are summed, each about twice as fine and half as strong, which gives detail at every scale ([fractional Brownian motion](${W('Fractional_Brownian_motion')}); Inigo Quilez has a [practical introduction](https://iquilezles.org/articles/fbm/)). Most layers start from it.`,
    ],
  ],
}

const SOLID: Partial<Record<StepId, Tech>> = {
  seed: SEED,
  plates: {
    intro: `A static take on ["Procedural Tectonic Planets"](${DOI('10.1111/cgf.13614')}) (Cortial et al., 2019) and Red Blob Games’ ["Procedural map generation on a sphere"](https://www.redblobgames.com/x/1843-planet-generation/): plate motion is read off once and never simulated through time.`,
    techniques: [
      [
        'Spherical Voronoi cells',
        `Plate centres are scattered over the sphere, rejecting any that land too close to another. Every point belongs to its nearest centre: a [Voronoi diagram](${W('Voronoi_diagram')}) on the sphere. Centres come in a fixed seeded order, so a smaller count keeps the first plates of a larger one.`,
      ],
      [
        'Domain warping',
        'Each point is first pushed sideways by smooth noise, so plate edges wander instead of running as straight arcs ([domain warping](https://iquilezles.org/articles/warp/)).',
      ],
      [
        'Euler poles',
        `A rigid plate on a sphere can only rotate about an axis through the centre ([Euler’s rotation theorem](${W('Euler%27s_rotation_theorem')})); where the axis meets the surface is its [Euler pole](${W('Plate_reconstruction#Euler_poles')}). Each plate gets a seeded axis and speed; the difference of two plates’ velocities at their shared edge says whether they collide, part or slide past.`,
      ],
      [
        'Boundary landforms',
        `Colliding continents raise a mountain belt with foothills. Ocean crust sinking under another plate ([subduction](${W('Subduction')})) digs a trench and lifts a coastal range or an [island arc](${W('Island_arc')}). Parting plates leave [mid-ocean ridges](${W('Mid-ocean_ridge')}) and [rift valleys](${W('Rift')}).`,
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
        `Noise folded as 1 − |n| and squared gives sharp crests and broad valleys. Each octave is scaled by the one before, so fine detail gathers on the ridges ([Ken Musgrave](${W('Ken_Musgrave')})’s ridged multifractal). It runs along mountain belts and island arcs, and on old worn-down ranges inside the plates.`,
      ],
      [
        'Coastal detail',
        `Extra noise at several scales is added near the shore only. It cuts bays, peninsulas and small islands, and [fjords](${W('Fjord')}) on high-latitude or mountainous coasts.`,
      ],
      [
        'Sea level as a quantile',
        `The sea level setting gives a target share of land. The coast is then put at the height that this share of the surface, weighted by area, lies above: a [quantile](${W('Quantile')}) of the heights measured on the coarse grid.`,
      ],
      [
        'Hypsometric curve',
        `Raw relief is remapped so heights are spread as on a real planet ([hypsometry](${W('Hypsometry')})): mostly lowland with a few high crests, and a sea floor with a shallow [shelf](${W('Continental_shelf')}), a steep shelf break and a deep abyss.`,
      ],
    ],
  },
  climate: {
    intro: 'Climate is a set of rules, not a simulation: each point gets a temperature and a moisture, and those pick its biome.',
    techniques: [
      [
        'Temperature',
        `It falls from the equator to the poles and with altitude (a [lapse rate](${W('Lapse_rate')})), plus a little noise so the bands are not ruler-straight.`,
      ],
      [
        'Prevailing winds',
        `Three belts per hemisphere, as in Earth’s [atmospheric circulation](${W('Atmospheric_circulation')}): [trade winds](${W('Trade_winds')}) up to 30°, [westerlies](${W('Westerlies')}) up to 60°, [polar easterlies](${W('Polar_easterlies')}) beyond.`,
      ],
      [
        'Rain shadows',
        `For every cell a parcel of air is followed along the wind from nine steps upwind. It picks up moisture over sea and rains it out where the ground rises ([orographic lift](${W('Orographic_lift')})), so the lee side of a range is dry: a [rain shadow](${W('Rain_shadow')}). A wet equatorial belt and dry subtropics are added on top.`,
      ],
      [
        'Biome weights',
        `[Smoothstep](${W('Smoothstep')}) thresholds on temperature, moisture, altitude and ruggedness give a blend of seven biomes: desert, grass, forest, jungle, tundra, rock and snow, much like a [Whittaker diagram](${W('Biome#Whittaker_(1962,_1970,_1975)_biome-types')}). Blending weights, not picking one class, keeps borders soft.`,
      ],
    ],
  },
  water: {
    intro:
      'The terrain decides where rivers run. Rainfall decides how wide they grow. A river can cross a desert if it gathers enough water in wetter hills upstream.',
    techniques: [
      [
        'Priority-flood (Barnes et al., 2014)',
        `Cells are visited lowest first, starting from the coast, with a [priority queue](${W('Priority_queue')}). A cell lower than the one it was reached from is raised to that level. Afterwards every cell has a downhill path to the sea, and the filled-in depth marks the lakes ([paper](https://arxiv.org/abs/1511.04463)).`,
      ],
      [
        'D8 flow routing',
        `Each cell drains into one of its eight neighbours, favouring steeper drops and softer ground. A stream joins an existing channel instead of crossing it. Runoff adds up downstream, and once enough water gathers, a visible river begins.`,
      ],
      [
        'River networks',
        `Follow any mapped stream past its junctions and you reach an outlet. The blueprint’s optional riverNetwork helper groups streams by outlet and measures [stream order](https://doc.esri.com/en/arcgis-pro/latest/tool-reference/spatial-analyst/stream-order.html). Two first-order streams make a second-order river. Another small stream leaves that Strahler order at two but raises the Shreve count of headwaters to three.`,
      ],
      [
        'Stream power erosion (Braun and Willett, 2013)',
        `Erosion grows with the water a channel carries and with its slope (the [stream power law](${W('Stream_power_law')})). A few implicit steps of that law carve valleys along the rivers ([paper](${DOI('10.1016/j.geomorph.2012.10.008')})).`,
      ],
      [
        'Lava flows (Favalli et al., 2005)',
        `On volcanic worlds, vents sit on high ground and mountain belts. From each, many paths follow the steepest slope of the flood-filled height, each over slightly shaken ground, so flows braid, rejoin and pool in basins as lava seas (the stochastic [DOWNFLOW](${DOI('10.1029/2004GL021718')}) model). Lava cools with distance from its vent, from white-hot through orange to dull red, as a cooling [black body](${W('Black-body_radiation')}) does.`,
      ],
      [
        'River plumes',
        `Where seas glow at night ([bioluminescence](${W('Bioluminescence')})), the flow accumulation gives the runoff each river mouth delivers. Parcels of that water are traced out to sea: they fan out and turn along the coast, to the right in the north and the left in the south, as real [river plumes](${W('River_plume')}) do under the [Coriolis force](${W('Coriolis_force')}). The glow is baked where they pass, and filaments along the ocean’s eddies are drawn inside it.`,
      ],
      [
        'Sandbars and reefs',
        'On Medium and High, wide rivers split around sandbars and spread out near sea level. Eddies curl the sediment into streaks as it mixes with seawater. In warm, clear shallows, broken reefs follow the depth of the seabed. Dark channels cut through the reefs into turquoise lagoons.',
      ],
      [
        'Sun glint (Cox and Munk, 1954)',
        `Open water mirrors the sun in a patch ([sunglint](${W('Sunglint')})) whose size follows measured wave-slope statistics for the local wind: calm water gives a small bright glint, rough water a wide dim one ([paper](${DOI('10.1364/JOSA.44.000838')})).`,
      ],
      [
        'Cloud reflections',
        'On High, the shader follows a reflected ray from the sea to the moving cloud layer. Rough water blurs the reflection, which stands out most near the rim of the planet.',
      ],
    ],
  },
  light: {
    intro: 'Orientation and sunlight are plain geometry, with no simulation behind them.',
    techniques: [
      AXIS,
      [
        'Bump mapping',
        `The planet is a smooth sphere. Slopes of the height map tilt the normal used for lighting ([bump mapping](${W('Bump_mapping')})), and that alone makes the relief visible.`,
      ],
      [
        'Horizon mapping (Max, 1988)',
        `For each texel the height of the horizon is baked in eight compass directions ([horizon mapping](${W('Horizon_mapping')})). A point is in shadow when the sun is below its horizon, so mountains cast long shadows at dawn and dusk without tracing rays ([paper](${DOI('10.1007/BF01905562')})).`,
      ],
    ],
  },
  air: {
    intro:
      'The sky follows the physically based models of [Bruneton and Neyret (2008)](https://ebruneton.github.io/precomputed_atmospheric_scattering/) and [Hillaire (2020)](https://github.com/sebh/UnrealEngineSkyAtmosphere), with heights exaggerated so the limb reads from orbit.',
    techniques: [
      [
        'Rayleigh and Mie scattering',
        `Air molecules scatter short wavelengths most ([Rayleigh scattering](${W('Rayleigh_scattering')})): a blue sky and red sunsets. Larger haze particles scatter every colour, mostly forward ([Mie scattering](${W('Mie_scattering')}), with a Henyey-Greenstein phase function). An [ozone](${W('Ozone_layer')})-like layer absorbs.`,
      ],
      [
        'Optical depth',
        `Density falls off exponentially with height (a [scale height](${W('Scale_height')})). Light is dimmed by exp(−density summed along its path), the [Beer-Lambert law](${W('Beer%E2%80%93Lambert_law')}) over the [optical depth](${W('Optical_depth')}), found by marching along the ray with the planet’s own shadow included.`,
      ],
      [
        'Lookup tables',
        `Those integrals are too slow per pixel, so a worker precomputes them into [lookup tables](${W('Lookup_table')}). The camera is [orthographic](${W('Orthographic_projection')}), so three numbers identify any view ray; they index a small 3D table and each pixel pays a fetch or two.`,
      ],
      [
        'Polar auroras',
        'In Night, turn up Auroras to see curtains around the magnetic poles. Spread moves the oval toward the equator, width thickens each curtain and motion sets how far the oval drifts. Following [Lawlor and Genetti](https://www.cs.uaf.edu/~olawlor/papers/2010/aurora/lawlor_aurora_2010.pdf), each curtain combines a moving pattern with colours that change with height. You can tint the lower edge and the high glow separately.',
      ],
      ['Multiple scattering', 'Light scattered more than once is approximated by one uniform (isotropic) term and is not traced.'],
    ],
  },
  weather: {
    intro:
      'Watch a cloud cross a coastline. In Sky, try Wind speed at 1.5× and Weather evolution at 0.5× to make clouds travel farther before they fade. Storminess controls how many storms form and how large they grow.',
    techniques: [
      [
        'Wind belts',
        'On Earth, [satellite cloud tracks](https://www-cdn.eumetsat.int/files/2020-04/pdf_conf_p57_s1_02_lonitz_v.pdf#page=5) show low clouds moving mostly west in the tropics and east in the middle latitudes. Planetory uses a weaker westward flow near the poles, where the direction varies more.',
      ],
      [
        'Wind speed',
        'We averaged [NOAA’s 1991–2020 winds](https://psl.noaa.gov/thredds/dodsC/Datasets/ncep.reanalysis.derived/pressure/uwnd.mon.ltm.1991-2020.nc.html) at 850 hPa, a pressure level in the lower atmosphere. The average changes direction near 27° north and south. At 1× Wind speed we exaggerate the average drift ninefold so you can see it. Spin speed turns the planet and leaves the wind unchanged.',
      ],
      [
        'Local currents',
        `Eddies from [curl noise](${CURL_NOISE}) and rotating storms bend the flow. A cloud can move against the prevailing wind. The GPU stores the weather in a [cube map](${W('Cube_mapping')}) with 384 × 384 pixels per face to keep detail around the poles.`,
      ],
      [
        'Backward tracing',
        `The GPU traces each pixel back along the wind and samples the pattern where the air came from ([semi-Lagrangian](${SEMI_LAGRANGIAN}) advection). The seed and clock determine the sky, so anyone joining late sees the same clouds.`,
      ],
      [
        'Flow-map cross-fade',
        `To keep the wind from stretching clouds into long streaks, two [flow maps](${FLOW_MAP}) take turns fading into view. The wind carries fine edges and billows for several minutes before fresh detail takes over.`,
      ],
      [
        'Sources and coverage',
        `[Fronts](${W('Weather_front')}) and the curved tails of [lows](${W('Extratropical_cyclone')}) add cloud. Subtropical high pressure favours clear skies. Raising Cloud cover lowers the threshold for clouds to appear.`,
      ],
      [
        'Cloud-top lighting',
        'On Medium, the shader compares the height of a cloud with two nearby heights to see which way the top slopes. High samples both sides of each crest, so even narrow billows catch the sun.',
      ],
      [
        'Storm life cycles',
        'Tropical storms start westward, then curve toward a pole and back east. Midlatitude lows travel east. Each storm follows a seeded path. Its swirl fades gradually into nearby clouds as the storm dies. Compare these simplified paths with [NOAA’s tropical cyclone tracks](https://www.ncei.noaa.gov/products/international-best-track-archive).',
      ],
      [
        'Weather spells',
        'The wind carries broad patches of building and clearing cloud. Where they meet, narrow ridges of cloud form fronts. Weather evolution controls how quickly cloud shapes change, skies clear and storms grow or fade. At 0× the wind can still carry and stretch clouds. Set both rates to 0× to freeze the clouds over the ground.',
      ],
    ],
  },
  orbit: {
    intro: 'Moons and rings are simple geometry around the planet, laid out from seeded random streams.',
    techniques: [
      [
        'Seeded layout',
        `A [linear congruential generator](${W('Linear_congruential_generator')}), seeded per feature, draws each moon’s size, orbit and phase in a fixed order, so the first moon is the same whether or not there is a second. Moons keep clear of the rings and of each other.`,
      ],
      [
        'Circular orbits',
        `Each moon follows a [circular orbit](${W('Circular_orbit')}) in the plane of the equator: its angle is a start phase plus time × speed. The speed follows [Kepler’s third law](${W('Kepler%27s_laws_of_planetary_motion')}): a moon twice as far out takes about 2.8 times as long.`,
      ],
      [
        'Ring texture',
        `A ring is a flat [annulus](${W('Annulus_(mathematics)')}) coloured by a texture that varies only along the radius, with seeded gaps and fine ringlets. [Mipmaps](${W('Mipmap')}) keep the ringlets from shimmering far away.`,
      ],
      [
        'Analytic shadows',
        `No [shadow map](${W('Shadow_mapping')}) is used. For each pixel a ray toward the sun is tested exactly against the spheres of the planet and moons ([line-sphere intersection](${W('Line%E2%80%93sphere_intersection')})) and the plane of the rings. Shadows stay crisp at any zoom, and the rings’ shadow shows their real gaps.`,
      ],
    ],
  },
  layers: {
    intro: 'How the layers become one picture.',
    techniques: [
      [
        'Worker and field',
        `Generation runs off the main thread in a [web worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API). Its result is a pair of 1024 × 512 textures in [equirectangular projection](${W('Equirectangular_projection')}) (longitude across, latitude up) that hold height, moisture, ridges, biome colour and ice, with derived maps for rivers, terrain shadows, night-side light (cities, lava, glowing seas) and air beside them.`,
      ],
      [
        'One fragment shader',
        `The planet is a sphere drawn with [three.js](https://threejs.org/) by one [fragment shader](${W('Shader#Pixel_shaders')}) that reads those textures for every pixel and layers ocean, land detail, cloud, shadows and air over them.`,
      ],
      [
        'Per-pixel detail',
        'Up close the textures run out of resolution, so the shader adds further noise octaves itself, with gullies after Rune Skovbo Johansen’s [erosion filter](https://blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html). Each octave fades out before it gets smaller than a pixel, which prevents shimmer ([band-limiting](https://iquilezles.org/articles/bandlimiting/)).',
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
        `East-west wind speed ([zonal flow](${W('Zonal_and_meridional_flow')})) is a sum of two cosine waves in latitude, and the band count sets their frequency. The colour belts use the same waves, so each band sits on a jet, as [on Jupiter](${W('Atmosphere_of_Jupiter#Zones,_belts_and_jets')}).`,
      ],
      [
        'Colour ramps in Oklab',
        `Band colours are a [Catmull-Rom spline](${W('Catmull%E2%80%93Rom_spline')}) through four palette colours in the [Oklab](https://bottosson.github.io/posts/oklab/) colour space, where equal steps look equal. Blends stay clean instead of muddy, with no flat plateau at a palette stop.`,
      ],
      [
        'Baked texture',
        `The GPU stores the folded bands in a [mipmapped](${W('Mipmap')}) texture. Smaller copies blend fine streaks together as you zoom out, keeping the bands steady in motion.`,
      ],
    ],
  },
  flow: {
    intro:
      'The bands are folded by really moving the gas along a wind field, an idea from S. Cameron’s [gaseous-giganticus](https://github.com/smcameron/gaseous-giganticus).',
    techniques: [
      [
        'Stream function',
        `One scalar field (a [stream function](${W('Stream_function')})) holds the jets, noise eddies and storms. The wind is its curl on the sphere, which has no divergence by construction ([curl noise](${CURL_NOISE})).`,
      ],
      [
        'Origin map',
        `For every texel a short backward step along the wind finds where its gas was a moment ago ([semi-Lagrangian](${SEMI_LAGRANGIAN}) advection, [midpoint rule](${W('Midpoint_method')})). Composing many such steps maps each texel to its origin, and the colours are looked up there once.`,
      ],
      [
        'Chaotic mixing',
        `A steady wind only shears gas along fixed streamlines. Switching between a few wind fields during the run stretches and folds it ([chaotic mixing](${W('Chaotic_mixing')})), which makes the curls and filaments.`,
      ],
      [
        'Flow-map streaks',
        `Fine streaks slide along the jets while the planet is shown. Two copies half a cycle apart are cross-faded, so the texture never stretches without end (a [flow map](${FLOW_MAP})).`,
      ],
    ],
  },
  storms: {
    intro: 'Storms are saved with the world: each has a place, a size and a twist.',
    techniques: [
      [
        'Seeded by index',
        `A storm depends only on the seed and its own index, so another count keeps the storms both counts share. The first is the major vortex, like the [Great Red Spot](${W('Great_Red_Spot')}); the others are smaller, each at its own seeded latitude.`,
      ],
      [
        'Shielded vortices',
        'Each storm adds a vortex to the stream function and masks the background flow under it. The jets go around the storm; inside, it spins.',
      ],
      [
        'Spiral arms',
        `Two arms of dye start across the core. The centre turns faster than the rim ([differential rotation](${W('Differential_rotation')})), which winds them into a spiral. On High, an extra layer of noise splits the arms into finer strands as you zoom in.`,
      ],
      [
        'Polar caps',
        `Each pole gets a seeded cluster of cyclones, as [Juno saw on Jupiter](${W('Atmosphere_of_Jupiter#Circumpolar_cyclones')}), or a hexagonal jet like [Saturn’s hexagon](${W('Saturn%27s_hexagon')}).`,
      ],
    ],
  },
  light: {
    intro: 'The cloud bands follow the equator. Changing the tilt turns the bands and poles together.',
    techniques: [
      AXIS,
      ['Equatorial plane', 'The equator lies perpendicular to the spin axis. The cloud bands stay at their latitudes as the planet tilts.'],
      [
        'Sunlit bands',
        'High treats bright plumes as raised clouds. The shader compares brightness toward and away from the sun to light one edge of a plume and shade the other.',
      ],
      [
        'Day and night',
        `The angle between the surface normal and the direction to the sun determines which side receives direct light ([Lambert’s cosine law](${W('Lambert%27s_cosine_law')})).`,
      ],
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
        'The planet is a sphere drawn with [three.js](https://threejs.org/) by one fragment shader that reads that texture and adds fine streaks, storm interiors, polar caps, ring and moon shadows and air.',
      ],
      [
        'Canonical and cosmetic',
        'Bands and storms come from the saved world. Fine detail is cosmetic and may differ between quality settings; the weather itself does not.',
      ],
    ],
  },
}

const STAR: Partial<Record<StepId, Tech>> = {
  seed: {
    techniques: [
      ['Seeded noise', 'The seed picks a repeatable starting point in a three-dimensional field of random values.'],
      ['Domain warping', 'Broad currents bend the pattern of smaller cells across the surface.'],
      ['Granulation', 'The shader combines several scales of bright and dark cells to suggest hot plasma rising and cooling.'],
    ],
  },
  light: {
    intro: 'The star shines from every angle as it rotates.',
    techniques: [
      AXIS,
      ['Limb darkening', 'The shader deepens the colour where the viewing ray grazes the surface.'],
      ['Corona', 'A transparent shell adds light in plumes that fade with distance from the edge.'],
    ],
  },
  layers: {
    intro: 'The surface and corona share the same colour and clock.',
    techniques: [
      ['Emission', 'The surface supplies its own light, so there is no day or night side.'],
      ['Depth testing', 'The opaque star hides the far side of the glowing shell behind it.'],
      ['Bloom', 'On Medium and High, bright pixels spread a little light into their surroundings.'],
    ],
  },
}

export function techFor(step: StepId, body: 'solid' | 'gas' | 'star'): Tech | undefined {
  return { star: STAR, gas: GAS, solid: SOLID }[body][step]
}
