# planetory/generator API

CPU generation. No DOM or three.js is required. Definitions and sampled fields use generator units, not renderer scene units.

These signatures are generated from the built declarations. Long GLSL string literals are shown as string. Named types in signatures are described on this page or in the other entry references. Internal implementation types remain available through inference; do not import private paths.

See [first planet](getting-started.md), [editing](editing.md), [Node generation](generator.md), [blueprints](blueprint.md) and [worker factories](workers.md) for executable examples.

## Most used

### Create a generation workflow

This entry creates CPU data, not a render system. Import the functions used below:

<!-- example: examples/node/lifecycle.mjs#L1-L1 -->
```js
import { createPlanetDefinition, serializePlanetDefinition, decodePlanetDefinition, generateSurfaceField } from 'planetory/generator'
```

[Full example](../examples/node/lifecycle.mjs).

### Describe a world

Generator definitions use families and canonical units. They are distinct from the user-facing WorldDescription.

<!-- example: examples/node/lifecycle.mjs#L4-L4 -->
```js
const body = createPlanetDefinition({ id: 'example', seed: 42, family: 'continental' })
```

[Full example](../examples/node/lifecycle.mjs).

### Change it

Create another immutable definition and generate its field.

<!-- example: examples/node/lifecycle.mjs#L5-L6 -->
```js
const edited = createPlanetDefinition({ id: body.id, seed: 43, family: 'continental' })
const field = generateSurfaceField(edited)
```

[Full example](../examples/node/lifecycle.mjs).

### Save it

The versioned definition round-trips through JSON.

<!-- example: examples/node/lifecycle.mjs#L7-L8 -->
```js
const saved = serializePlanetDefinition(edited)
const loaded = decodePlanetDefinition(saved)
```

[Full example](../examples/node/lifecycle.mjs).

### Dispose

There is no GPU allocation or dispose method. Release your references to definitions and fields when finished. Returning just the results keeps ownership explicit:

<!-- example: examples/node/lifecycle.mjs#L9-L9 -->
```js
return { body, edited, field, saved, loaded }
```

[Full example](../examples/node/lifecycle.mjs).

## All exports, alphabetically

<!-- public-exports -->

## assembleBands

Join bands covering every row, then apply the solid pole collapse. Same bytes as one pass.

```ts
function assembleBands(input: PlanetBody, bands: FieldBand[]): PlanetPixels;
```

## assessHabitablePlanet

Bounded canonical-data check, not an exhaustive guarantee about every point in a region.

```ts
function assessHabitablePlanet(definition: PlanetDefinition, field: Field): PlanetSuitability;
```

## Batch

Working arrays for evaluating up to `capacity` directions at once.

```ts
class Batch {
    readonly capacity: number;
    readonly X: Float64Array;
    readonly Y: Float64Array;
    readonly Z: Float64Array;
    readonly coarse: Float64Array;
    readonly plate: Float64Array;
    readonly windMoisture: Float64Array;
    readonly relief: Float64Array;
    readonly elevation: Float64Array;
    readonly moisture: Float64Array;
    readonly temperature: Float64Array;
    readonly ridge: Float64Array;
    readonly cloud: Float64Array;
    readonly detail: Float64Array;
    readonly CX: Float64Array;
    readonly CY: Float64Array;
    readonly CZ: Float64Array;
    readonly a: Float64Array;
    readonly b: Float64Array;
    readonly c: Float64Array;
    readonly d: Float64Array;
    readonly e: Float64Array;
    readonly plateRows: Map<number, Float64Array<ArrayBufferLike>>;
    constructor(capacity: number);
}
```

## BiomePalette

Hex colours for land biomes and ocean.

```ts
type BiomePalette = Readonly<{
    desert: string;
    grass: string;
    forest: string;
    jungle: string;
    tundra: string;
    rock: string;
    snow: string;
    ocean: string;
}>;
```

## biomeWeights

The renderer's per-pixel biome detail (biomeDetail.ts) mirrors these rules.

```ts
function biomeWeights(temperature: number, moisture: number, altitude: number, ridge: number): BiomeWeights;
```

## BiomeWeights

Relative contributions of the seven land biomes at a sampled point.

```ts
type BiomeWeights = {
    desert: number;
    grass: number;
    forest: number;
    jungle: number;
    tundra: number;
    rock: number;
    snow: number;
};
```

## blend

Interpolate two direction vectors and normalize the result onto the sphere.

```ts
function blend(a: Direction, b: Direction, t: number): Direction;
```

## boundaryClearance

Signed angular margin to the ACTUAL polygon edges, for either dual construction.

```ts
function boundaryClearance(_topology: Topology, cell: Cell, n: Direction): number;
```

## buildField

The generated buffer is the geography, not an LOD. A definition selects the canonical generator.

```ts
function buildField(r: LegacySurfaceRecipe): Generator<void, Field>;
```

## buildHabitablePlanetDefinition

Cooperatively build a world with dry, gently sloping regions.

```ts
function buildHabitablePlanetDefinition(options: Parameters<typeof createPlanetDefinition>[0]): Generator<void, {
    definition: Readonly<{
        schemaVersion: 1;
        generatorVersion: typeof import("./definition.js").SURFACE_GENERATOR_VERSION;
        samplingVersion: typeof import("./definition.js").SURFACE_SAMPLING_VERSION;
        canonicalHeight: typeof import("./definition.js").CANONICAL_SURFACE_HEIGHT;
        id: string;
        seed: number;
        family: import("./index.js").PlanetFamily;
        radius: number;
        topology: Readonly<{
            version: typeof import("./topology.js").TOPOLOGY_VERSION;
            frequency: number;
            style: import("./topology.js").GridStyle;
        }>;
        terrain: Readonly<{
            seed: number;
            scale: number;
            sea: number;
            warp: number;
            contrast: number;
            plates?: number;
        }>;
        climate: Readonly<{
            seed: number;
            warmth: number;
            wetness: number;
            latitudeCooling: number;
            lapse: number;
        }>;
        clouds: Readonly<{
            seed: number;
            coverage: number;
        }>;
        palette: import("./index.js").BiomePalette;
    }>;
    suitability: Readonly<{
        sampledLandFraction: number;
        suitableRegions: readonly number[];
    }>;
    attempts: number;
    usedFallback: boolean;
}, any>;
```

## buildSurfaceField

The canonical solid field, yielding between row batches so a server can
interleave other work. The generated buffer is the geography, not an LOD.

```ts
function buildSurfaceField(input: PlanetDefinition): Generator<void, Field>;
```

## byte

Field channels are bytes of values in [0, 1].

```ts
const byte: (v: number) => number
```

## cachedTerrainPlan

Plans for point queries, kept for the few most recent worlds.

```ts
function cachedTerrainPlan(definition: PlanetDefinition): TerrainPlan;
```

## CANONICAL_SURFACE_HEIGHT

Fixed for this generator, NOT a graphics-quality choice. Larger budgets need a new version.

```ts
const CANONICAL_SURFACE_HEIGHT = 512
```

## Cell

A spherical region with its centre and indices of corners and neighbours.

```ts
type Cell = Readonly<{
    id: number;
    center: Direction;
    corners: readonly number[];
    neighbours: readonly number[];
    edgeNormals: readonly Direction[];
}>;
```

## cellArea

Compute a cell's spherical area on the unit sphere.

```ts
function cellArea(topology: Topology, cell: Cell): number;
```

## cellAt

Nearest centre is only a broad phase. Polygon tests ensure the pick matches the drawn borders.

```ts
function cellAt(topology: Topology, direction: Direction): number;
```

## clamp

Clamp a number to the interval zero through one.

```ts
const clamp: (x: number) => number
```

## collapseSolidPoles

Collapse the last half-texel at each pole to one value shared by every longitude: no pole seam.

```ts
function collapseSolidPoles(width: number, height: number, pixels: Uint8Array, biomes: Uint8Array): void;
```

## containsDirection

Test whether a direction lies within a spherical cell.

```ts
function containsDirection(cell: Cell, n: Direction, tolerance?: number): boolean;
```

## createBiomeColourSampler

Capture this preview's palette; later authoring edits create a new sampler.

```ts
function createBiomeColourSampler(palette: PlanetDefinition['palette']): (sample: SurfaceSample) => readonly [
    number,
    number,
    number
];
```

## createGasGiant

Create and validate a resolved gas definition from a seed, ID and optional palette/radius.

```ts
function createGasGiant(options: {
    id: string;
    seed: number;
    radius?: number;
    palette?: GasPalette;
}): GasGiantDefinition;
```

## createGasMapBuilder

Cooperative row builder: cancellation is dropping the builder, never exposing a partial map.

```ts
function createGasMapBuilder(definition: GasGiantDefinition): {
    progress: () => number;
    step(rows?: number): GasMap | undefined;
};
```

## createGasSampler

Linear RGB. The caller fixes a definition once; no random numbers or time in the sampling path.

```ts
function createGasSampler(value: GasGiantDefinition): (direction: Direction) => Direction;
```

## createGasWeatherBuilder

Build canonical half-float weather channels in bounded row batches. Call step until it returns the completed map.

```ts
function createGasWeatherBuilder(input: GasGiantDefinition): {
    progress: () => number;
    step(rows?: number): GasWeatherMap | undefined;
};
```

## createHabitablePlanetDefinition

Run the bounded habitable-world builder synchronously; returns a definition and suitability evidence or throws when qualification fails.

```ts
function createHabitablePlanetDefinition(options: Parameters<typeof createPlanetDefinition>[0]): {
    definition: Readonly<{
        schemaVersion: 1;
        generatorVersion: typeof import("./definition.js").SURFACE_GENERATOR_VERSION;
        samplingVersion: typeof import("./definition.js").SURFACE_SAMPLING_VERSION;
        canonicalHeight: typeof import("./definition.js").CANONICAL_SURFACE_HEIGHT;
        id: string;
        seed: number;
        family: import("./index.js").PlanetFamily;
        radius: number;
        topology: Readonly<{
            version: typeof import("./topology.js").TOPOLOGY_VERSION;
            frequency: number;
            style: import("./topology.js").GridStyle;
        }>;
        terrain: Readonly<{
            seed: number;
            scale: number;
            sea: number;
            warp: number;
            contrast: number;
            plates?: number;
        }>;
        climate: Readonly<{
            seed: number;
            warmth: number;
            wetness: number;
            latitudeCooling: number;
            lapse: number;
        }>;
        clouds: Readonly<{
            seed: number;
            coverage: number;
        }>;
        palette: import("./index.js").BiomePalette;
    }>;
    suitability: Readonly<{
        sampledLandFraction: number;
        suitableRegions: readonly number[];
    }>;
    attempts: number;
    usedFallback: boolean;
};
```

## createPlanetBody

Creation resolves every parameter. Persist this result, never a preset name.

```ts
function createPlanetBody(options: {
    id: string;
    seed: number;
    radius?: number;
    family?: PlanetFamily;
    gas?: GasPalette;
}): PlanetBody;
```

Example from [examples/node/generate.mjs](../examples/node/generate.mjs):

<!-- example: examples/node/generate.mjs -->
```js
import { createPlanetBody, generateSurfaceField, sampleField } from 'planetory/generator'

export function generate(seed = 42) {
  const body = createPlanetBody({ id: 'example', seed, family: 'continental' })
  const field = generateSurfaceField(body)
  return { body, field, height: sampleField(field, [1, 0, 0]) }
}
```

## createPlanetDefinition

Pure, repeatable candidate generation. Supply a server-owned ID/seed; persist the RESULT once.

```ts
function createPlanetDefinition(options: {
    id: string;
    seed: number;
    radius?: number;
    family?: PlanetFamily;
    style?: GridStyle;
}): PlanetDefinition;
```

## createPlanetTopology

Build a spherical grid at the frequency selected for a generator-space radius.

```ts
function createPlanetTopology(radius: number, style?: GridStyle): Readonly<{
    version: typeof TOPOLOGY_VERSION;
    frequency: number;
    level: number;
    style: GridStyle;
    cells: readonly import("./topology.js").Cell[];
    corners: readonly import("./topology.js").Direction[];
    edges: readonly (readonly [
        number,
        number
    ])[];
}>;
```

## createSurfaceTopology

Canonical unit-sphere address space: N = 10 f² + 2, with twelve pentagons.
Powers of two retain the approved midpoint geometry and original cell ordering.
Other frequencies factor into midpoint splits followed by an integer barycentric
refinement. Shared edges are keyed by integer vertex IDs/weights, never float rounding.
`level` is a conservative tessellation tier, not the persistent address resolution.

```ts
function createSurfaceTopology(frequency: number, style?: GridStyle): Topology;
```

## createTopology

Legacy level-based lab fixtures. New planet definitions store frequency explicitly.

```ts
function createTopology(level: number, style?: GridStyle): Topology;
```

## cross

The three-dimensional vector cross product.

```ts
const cross: (a: Direction, b: Direction) => Direction
```

## cubicWeights

B-spline weights mirrored by the shader's four bilinear taps. Never allow overshoot.

```ts
function cubicWeights(f: number): readonly number[];
```

## decodeGasGiant

Parse JSON text and validate a gas definition.

```ts
function decodeGasGiant(json: string): GasGiantDefinition;
```

## decodePlanetDefinition

Parse JSON text and validate a solid definition.

```ts
function decodePlanetDefinition(text: string): PlanetDefinition;
```

## Direction

Fixed-resolution spherical regions; independent of the visible terrain and its mesh.

```ts
type Direction = readonly [
    number,
    number,
    number
];
```

## dot

The three-dimensional vector dot product.

```ts
const dot: (a: Direction, b: Direction) => number
```

## fbm

Sample seeded fractal lattice noise at a direction for the requested scale and octave count.

```ts
function fbm(n: Direction, scale: number, seed: number, octaves: number): number;
```

## fbmRow

`fbm` for a list of points, bit for bit: octaves are added per point in the same order.

```ts
function fbmRow(out: Float64Array, X: Float64Array, Y: Float64Array, Z: Float64Array, count: number, scale: number, seed: number, octaves: number): void;
```

## Field

Packed solid geography: RGBA bytes, optional biome bytes and reconstruction identity.

```ts
type Field = {
    width: number;
    height: number;
    pixels: Uint8Array<ArrayBuffer>;
    sampling?: 'linear' | 'cubic';
    biomes?: Uint8Array<ArrayBuffer>;
    key?: string;
};
```

## FIELD_HEIGHT

Canonical solid field row count; independent of renderer quality.

```ts
const FIELD_HEIGHT = 512
```

## FIELD_WIDTH

Canonical solid field column count; independent of renderer quality.

```ts
const FIELD_WIDTH: number
```

## FieldBand

One band of rows, computed independently of every other band. Solid bands take the world's plan.

```ts
type FieldBand = {
    first: number;
    end: number;
    field: Uint8Array | Uint16Array;
    biomes?: Uint8Array;
};
```

## fieldTransfers

Unique buffers only: fields may share the same canonical data within a worker reply.

```ts
function fieldTransfers(field: Field): ArrayBuffer[];
```

## GAS_GENERATOR

The saved gas generator identifier.

```ts
const GAS_GENERATOR: "gas-bands-v1"
```

## GAS_MAP_HEIGHT

Canonical gas map row count.

```ts
const GAS_MAP_HEIGHT = 512
```

## GAS_MAP_WIDTH

Canonical gas map column count.

```ts
const GAS_MAP_WIDTH = 1024
```

## GAS_PALETTES

Creation defaults only. Saved gas worlds contain their resolved palette, never this lookup.

```ts
const GAS_PALETTES: {
    readonly lagoon: {
        readonly label: "Lagoon · teal / copper";
        readonly colors: readonly [
            "#103949",
            "#287e88",
            "#8dc5b9",
            "#f1dfb4",
            "#b96d46"
        ];
    };
    readonly amethyst: {
        readonly label: "Amethyst · violet / peach";
        readonly colors: readonly [
            "#302042",
            "#735295",
            "#bd91b7",
            "#f5dac5",
            "#e78c78"
        ];
    };
    readonly cobalt: {
        readonly label: "Cobalt · blue / pearl";
        readonly colors: readonly [
            "#182748",
            "#335ba1",
            "#62a0c9",
            "#d5eced",
            "#bc9472"
        ];
    };
    readonly ember: {
        readonly label: "Ember · burgundy / gold";
        readonly colors: readonly [
            "#381f35",
            "#95534b",
            "#df965a",
            "#f8dfb5",
            "#8e77a6"
        ];
    };
    readonly jade: {
        readonly label: "Jade · emerald / ivory";
        readonly colors: readonly [
            "#183a34",
            "#367662",
            "#a2bc80",
            "#eee4bf",
            "#628eb0"
        ];
    };
    readonly pearl: {
        readonly label: "Pearl · slate / rose";
        readonly colors: readonly [
            "#30384d",
            "#6c829c",
            "#bec1d1",
            "#f1e4dd",
            "#cd9a99"
        ];
    };
}
```

## gasAppearanceKey

No ID, radius, presentation quality or camera in the appearance identity.

```ts
function gasAppearanceKey(value: GasGiantDefinition): string;
```

## GasGiantDefinition

Gas cloud tops have no terrain/sea/region-address fields: not a surface-construction definition.

```ts
type GasGiantDefinition = Readonly<{
    schema: 1;
    kind: 'gas-giant';
    generator: typeof GAS_GENERATOR;
    id: string;
    seed: number;
    radius: number;
    flowSeed: number;
    detailSeed: number;
    bands: number;
    turbulence: number;
    contrast: number;
    palette: readonly [
        string,
        string,
        string,
        string,
        string
    ];
    storms: readonly GasStorm[];
}>;
```

## gasHalf

Round a bounded [0,1] weather sample to IEEE binary16 without rendering imports.

```ts
function gasHalf(value: number): number;
```

## GasMap

An RGBA byte image of sampled gas appearance with its identity key.

```ts
type GasMap = {
    width: number;
    height: number;
    pixels: Uint8Array<ArrayBuffer>;
    key: string;
};
```

## GasPalette

A supported named gas palette.

```ts
type GasPalette = keyof typeof GAS_PALETTES;
```

## gasRows

Rows [first, end) of gas weather (binary16, four channels) into a band buffer.

```ts
function gasRows(definition: GasGiantDefinition, first: number, end: number, pixels?: Uint16Array): Uint16Array<ArrayBufferLike>;
```

## gasSrgb

Convert one linear-light colour component to sRGB encoding.

```ts
const gasSrgb: (v: number) => number
```

## GasStorm

A saved gas storm's location, angular dimensions and twist.

```ts
type GasStorm = Readonly<{
    longitude: number;
    latitude: number;
    width: number;
    height: number;
    twist: number;
}>;
```

## gasWeatherAt

Unwarped numeric weather. Storms and palette blending stay at display resolution.

```ts
function gasWeatherAt(p: Direction, d: GasGiantDefinition): readonly [
    number,
    number,
    number,
    number
];
```

## gasWeatherKey

Palette, band and storm edits reuse this field; only its noise seeds matter.

```ts
function gasWeatherKey(d: GasGiantDefinition): string;
```

## GasWeatherMap

Packed half-float canonical weather channels with dimensions and identity.

```ts
type GasWeatherMap = {
    width: number;
    height: number;
    pixels: Uint16Array<ArrayBuffer>;
    key: string;
};
```

## generateBand

Generate a bounded row range for a resolved body; join with `assembleBands`.

```ts
function generateBand(input: PlanetBody, first: number, end: number, plan?: TerrainPlan): FieldBand;
```

## generateField

Synchronous worker/lab entry point; servers can yield between bounded row batches.

```ts
function generateField(r: LegacySurfaceRecipe): Field;
```

## generateGasMap

Generate a full gas appearance image synchronously from a validated definition.

```ts
function generateGasMap(definition: GasGiantDefinition): GasMap;
```

## generatePlanetPixels

A whole field on this thread. No graphics-quality input: this data is the construction geography.

```ts
function generatePlanetPixels(input: PlanetBody): PlanetPixels;
```

## generateSurfaceField

Generate the full canonical solid field synchronously. Run in a worker for interactive applications.

```ts
function generateSurfaceField(definition: PlanetDefinition): Field;
```

## GridStyle

The spherical region layout: centroid or Voronoi.

```ts
type GridStyle = 'centroid' | 'voronoi';
```

## hash

Deterministic integer-coordinate noise in the zero-to-one range.

```ts
function hash(x: number, y: number, z: number, seed: number): number;
```

## iceCover

Compute ice coverage from the generator's temperature value.

```ts
const iceCover: (temperature: number) => number
```

## isGasBody

Narrow a resolved body to a gas definition.

```ts
const isGasBody: (body: PlanetBody) => body is GasGiantDefinition
```

## isSurfaceAddress

Validate the shape and bounds of a saved region address.

```ts
function isSurfaceAddress(value: unknown): value is SurfaceAddress;
```

## LEGACY_CANONICAL_HEIGHT

Row count of historical lab fields. New applications should use versioned definitions.

```ts
const LEGACY_CANONICAL_HEIGHT = 128
```

## legacySample

Historical generation is frozen, including its 128-row placement geography.

```ts
function legacySample(n: Direction, seed: number, scale: number): readonly number[];
```

## LegacySurfaceRecipe

Legacy field input. Supply a resolved definition for current canonical generation.

```ts
type LegacySurfaceRecipe = {
    seed: number;
    scale: number;
    quality: number;
    definition?: PlanetDefinition;
};
```

## linearColour

An sRGB palette colour in linear light, as the field's biome colours are stored.

```ts
function linearColour(hex: string): readonly [
    number,
    number,
    number
];
```

## longitudeTable

Return cached sine and cosine tables at canonical field column centres.

```ts
function longitudeTable(width?: number): {
    cos: Float64Array<ArrayBuffer>;
    sin: Float64Array<ArrayBuffer>;
};
```

## MAX_GAS_STORMS

The most storms a gas giant holds.

```ts
const MAX_GAS_STORMS = 10
```

## MAX_PLANET_RADIUS

Largest supported generator radius, in reference-planet units.

```ts
const MAX_PLANET_RADIUS = 3
```

## MIN_PLANET_RADIUS

Smallest supported generator radius, in reference-planet units.

```ts
const MIN_PLANET_RADIUS = 0.5
```

## mix

Linear interpolation of two scalar values; the fraction is not clamped.

```ts
const mix: (a: number, b: number, t: number) => number
```

## noiseRow

One lattice-noise octave for a list of points: out[i] = noise(X[i] * scale + 17.3, ...),
exactly as one `fbm` octave samples it. Neighbouring points usually share a
lattice cell, so the eight corner hashes of the last cell are kept and reused.

```ts
function noiseRow(out: Float64Array, X: Float64Array, Y: Float64Array, Z: Float64Array, count: number, scale: number, seed: number): void;
```

## parseGasGiant

Validate and normalize an unknown object as a resolved gas definition.

```ts
function parseGasGiant(value: unknown): GasGiantDefinition;
```

## parsePlanetBody

Validate either a solid or a gas definition according to its kind discriminator.

```ts
function parsePlanetBody(value: unknown): PlanetBody;
```

## parsePlanetDefinition

Reject unsupported/corrupt worlds rather than quietly rerolling them. Copy and freeze nested records.

```ts
function parsePlanetDefinition(value: unknown): PlanetDefinition;
```

## placePoints

Place arbitrary directions, interpolated as field texels at the same position are.

```ts
function placePoints(plan: TerrainPlan, batch: Batch, points: readonly Direction[]): void;
```

## placeRow

Place texel row `y` of the canonical field: directions, smooth inputs and
interpolated plate features. Bilinear lookups are split into a row pass and
an along-row pass; `placePoints` computes the same interpolation per point.

```ts
function placeRow(plan: TerrainPlan, batch: Batch, y: number, cos: Float64Array, sin: Float64Array): void;
```

## PLANET_FAMILIES

Supported solid generator families and their preset ranges.

```ts
const PLANET_FAMILIES: {
    readonly continental: {
        readonly label: "Continents · mixed climate";
        readonly sea: readonly [
            0.44,
            0.53
        ];
        readonly scale: readonly [
            2,
            3.9
        ];
        readonly warmth: readonly [
            0.85,
            1.04
        ];
        readonly wetness: readonly [
            0.43,
            0.66
        ];
    };
    readonly monsoon: {
        readonly label: "Monsoon · warm and lush";
        readonly sea: readonly [
            0.42,
            0.53
        ];
        readonly scale: readonly [
            2.6,
            4.3
        ];
        readonly warmth: readonly [
            1,
            1.13
        ];
        readonly wetness: readonly [
            0.64,
            0.8
        ];
    };
    readonly 'cold-steppe': {
        readonly label: "Cold steppe · ice and dry plains";
        readonly sea: readonly [
            0.38,
            0.49
        ];
        readonly scale: readonly [
            2.1,
            4
        ];
        readonly warmth: readonly [
            0.61,
            0.78
        ];
        readonly wetness: readonly [
            0.3,
            0.53
        ];
    };
    readonly island: {
        readonly label: "Ocean islands · fragmented coasts";
        readonly sea: readonly [
            0.51,
            0.56
        ];
        readonly scale: readonly [
            4.2,
            6.6
        ];
        readonly warmth: readonly [
            0.89,
            1.08
        ];
        readonly wetness: readonly [
            0.56,
            0.78
        ];
    };
    readonly alien: {
        readonly label: "Alien biosphere · unusual palette";
        readonly sea: readonly [
            0.4,
            0.54
        ];
        readonly scale: readonly [
            2.2,
            5
        ];
        readonly warmth: readonly [
            0.76,
            1.07
        ];
        readonly wetness: readonly [
            0.4,
            0.73
        ];
    };
}
```

## PLANET_PALETTES

Available solid biome palettes grouped by generator family.

```ts
const PLANET_PALETTES: Readonly<Record<PlanetFamily, readonly BiomePalette[]>>
```

## PlanetBody

A resolved solid or gas definition; narrow with `isGasBody`.

```ts
type PlanetBody = PlanetDefinition | GasGiantDefinition;
```

## planetBodyKey

Canonical serialized identity of a validated resolved body.

```ts
const planetBodyKey: (body: PlanetBody) => string
```

## PlanetDefinition

A complete versioned solid body, including terrain, climate, clouds, palette and topology.

```ts
type PlanetDefinition = Readonly<{
    schemaVersion: 1;
    generatorVersion: typeof SURFACE_GENERATOR_VERSION;
    samplingVersion: typeof SURFACE_SAMPLING_VERSION;
    canonicalHeight: typeof CANONICAL_SURFACE_HEIGHT;
    id: string;
    seed: number;
    family: PlanetFamily;
    radius: number;
    topology: Readonly<{
        version: typeof TOPOLOGY_VERSION;
        frequency: number;
        style: GridStyle;
    }>;
    terrain: Readonly<{
        seed: number;
        scale: number;
        sea: number;
        warp: number;
        contrast: number;
        plates?: number;
    }>;
    climate: Readonly<{
        seed: number;
        warmth: number;
        wetness: number;
        latitudeCooling: number;
        lapse: number;
    }>;
    clouds: Readonly<{
        seed: number;
        coverage: number;
    }>;
    palette: BiomePalette;
}>;
```

## PlanetFamily

Creation tuning only. Resolved numbers/colours are copied into each saved world.

```ts
type PlanetFamily = 'continental' | 'monsoon' | 'cold-steppe' | 'island' | 'alien';
```

## PlanetPixels

Worker-ready packed planet data, with canonical identity and optional prepared maps.

```ts
type PlanetPixels = {
    key: string;
    width: number;
    height: number;
    field: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>;
    biomes?: Uint8Array<ArrayBuffer>;
};
```

## PlanetSuitability

Sampled land fraction and suitable region IDs from bounded habitability checks.

```ts
type PlanetSuitability = Readonly<{
    sampledLandFraction: number;
    suitableRegions: readonly number[];
}>;
```

## PLATE_COUNT_RANGE

The range of an explicit tectonic plate count. Without one the seed decides (11 to 17, or 18 to 24 on island worlds).

```ts
const PLATE_COUNT_RANGE: readonly [
    4,
    32
]
```

## plateCount

How many plates a world has: its explicit count, or 11 to 17 from the seed
(18 to 24 on island worlds). Plates are placed in the same seeded order
whatever the count, so a smaller count keeps the first plates of a larger one.

```ts
function plateCount(definition: PlanetDefinition): number;
```

## plateOwner

The plate that owns a direction, from the smooth inputs of point `index`
in `coarse` (a batch's, as `placePoints` fills them). `warped` receives the
warped direction ownership is decided at.

```ts
function plateOwner(plates: Plates, x: number, y: number, z: number, coarse: ArrayLike<number>, index: number, warped: Float64Array): number;
```

## Plates

Seeded plate centres, spin vectors, crust classification and pairwise geometry.

```ts
type Plates = Readonly<{
    count: number;
    centre: Float64Array;
    spin: Float64Array;
    continental: Uint8Array;
    crust: Float64Array;
    buoyancy: Float64Array;
    inverseSeparation: Float64Array;
}>;
```

## REFERENCE_REGION_AREA

Target mean region area at the reference generator radius.

```ts
const REFERENCE_REGION_AREA: number
```

## REFERENCE_REGION_COUNT

Region count used as the sizing reference at radius one.

```ts
const REFERENCE_REGION_COUNT = 642
```

## RegionBiome

A land biome name or ocean for a region summary.

```ts
type RegionBiome = keyof BiomeWeights | 'ocean';
```

## regionTerrain

The public terrain of one region, from its centre and two rings of points
towards its corners: the share of those points above the saved sea level and
the strongest biome on its land. A coarse summary for survey and display, not
a placement check against the canonical field.

```ts
function regionTerrain(definition: PlanetDefinition, topology: Topology, regionId: number): RegionTerrain;
```

## RegionTerrain

Coarse sampled land share and dominant biome of a region.

```ts
type RegionTerrain = Readonly<{
    landShare: number;
    biome: RegionBiome;
}>;
```

## sampleField

Reconstruct a packed field channel at a unit direction, wrapping longitude and clamping latitude.

```ts
function sampleField(field: Field, n: Direction, channel?: number): number;
```

## samplePlanet

Sample the generator's unrounded surface at one direction; packed-field reconstruction can differ by byte rounding.

```ts
const samplePlanet: (def: PlanetDefinition, n: Direction) => SurfaceSample
```

## samplePlanetPoints

The canonical surface at any directions, from the same plan and code as the
field rows. Point queries (survey summaries, previews) agree with the field
except for its byte rounding and reconstruction.

```ts
function samplePlanetPoints(def: PlanetDefinition, points: readonly Direction[]): SurfaceSample[];
```

## seededGasStorms

A gas giant's storms from its seed: 4 to 8 by default, or `count` (0 to 10).
Each storm's place and size depend only on the seed and its index, so a
different count keeps the storms both lists share.

```ts
function seededGasStorms(seed: number, count?: number): GasStorm[];
```

## seedFor

Named streams do not change when another kind of random parameter is added.

```ts
function seedFor(seed: number, label: string): number;
```

## serializeGasGiant

Validate a gas definition and serialize it in canonical form.

```ts
function serializeGasGiant(definition: GasGiantDefinition): string;
```

## serializePlanetDefinition

Validate a solid definition and serialize it in canonical form.

```ts
function serializePlanetDefinition(definition: PlanetDefinition): string;
```

## smooth

Clamped cubic smoothstep interpolation between two scalar boundaries.

```ts
function smooth(a: number, b: number, x: number): number;
```

## solidRows

Rows [first, end) of a solid field into band buffers that start at row `first`.

```ts
function solidRows(plan: TerrainPlan, first: number, end: number, pixels?: Uint8Array, biomes?: Uint8Array): {
    pixels: Uint8Array<ArrayBufferLike>;
    biomes: Uint8Array<ArrayBufferLike>;
};
```

## subtract

Subtract two three-dimensional vectors.

```ts
const subtract: (a: Direction, b: Direction) => Direction
```

## surface

Surface samples for `count` placed directions: elevation, moisture, temperature, ridge and cloud.

```ts
function surface(plan: TerrainPlan, batch: Batch, count: number): void;
```

## SURFACE_GENERATOR_VERSION

Identifier for the current canonical solid generator.

```ts
const SURFACE_GENERATOR_VERSION: "tectonic-v1"
```

## SURFACE_SAMPLING_VERSION

Identifier for canonical field reconstruction.

```ts
const SURFACE_SAMPLING_VERSION: "bspline-u8-v1"
```

## SurfaceAddress

A persisted region address keeps this identity, not recalculate it from a quality setting.

```ts
type SurfaceAddress = Readonly<{
    planetId: string;
    topologyVersion: typeof TOPOLOGY_VERSION;
    frequency: number;
    style: GridStyle;
    cellId: number;
}>;
```

## surfaceFieldKey

Return the canonical identity of a definition-backed or historical field recipe.

```ts
function surfaceFieldKey(r: Pick<LegacySurfaceRecipe, 'seed' | 'scale' | 'definition'>): string;
```

## SurfaceSample

Unrounded elevation, temperature, moisture, ridge, cloud, ice and biome weights.

```ts
type SurfaceSample = {
    elevation: number;
    temperature: number;
    moisture: number;
    ridge: number;
    cloud: number;
    ice: number;
    weights: BiomeWeights;
};
```

## surfaceSizing

Select the discrete resolution nearest the requested constant mean region area.

```ts
function surfaceSizing(radius: number): {
    readonly radius: number;
    readonly frequency: number;
    readonly regionCount: number;
    readonly regionArea: number;
    readonly meanWidthRatio: number;
    readonly topologyVersion: "icosphere-dual-v2";
};
```

## tangentFrame

Construct two tangent vectors at a unit direction.

```ts
function tangentFrame(n: Direction): readonly [
    Direction,
    Direction
];
```

## targetLandShare

Land share from the saved sea level and contrast: higher sea, less land; higher contrast, steeper relief.

```ts
function targetLandShare(definition: PlanetDefinition): number;
```

## terrainPlan

Measure a world on the coarse grid: its plates, smooth inputs, coast, hypsometry and winds.

```ts
function terrainPlan(definition: PlanetDefinition): TerrainPlan;
```

## TerrainPlan

Everything a world needs before any texel is evaluated. Plain data: helper workers receive a copy.

```ts
type TerrainPlan = Readonly<{
    definition: PlanetDefinition;
    island: boolean;
    land: number;
    plates: Plates;
    coarse: Float32Array;
    wind: Float32Array;
    shore: number;
    coast: number;
    peak: number;
    abyss: number;
}>;
```

## Topology

A complete spherical grid with cells, corners, layout style and frequency.

```ts
type Topology = Readonly<{
    version: typeof TOPOLOGY_VERSION;
    frequency: number;
    level: number;
    style: GridStyle;
    cells: readonly Cell[];
    corners: readonly Direction[];
    edges: readonly (readonly [
        number,
        number
    ])[];
}>;
```

## TOPOLOGY_VERSION

Version of spherical region layout and addressing.

```ts
const TOPOLOGY_VERSION: "icosphere-dual-v2"
```

## triangleArea

Area of a spherical triangle on the unit sphere.

```ts
function triangleArea(a: Direction, b: Direction, c: Direction): number;
```

## unit

Normalize a three-dimensional vector to unit length.

```ts
function unit(v: Direction): Direction;
```

## validatePlanetRadius

Radius is in reference-planet units, never camera pixels or presentation zoom.

```ts
function validatePlanetRadius(radius: number): number;
```
