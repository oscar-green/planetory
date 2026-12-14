# planetory/generator API

CPU generation with no DOM and no three.js. Runs in Node and in workers. See [Generate in Node](generator.md).

Generated from the type declarations. Every export is listed alphabetically.

<!-- public-exports -->

## buildSurfaceField

Build the canonical solid field, yielding between row batches so a server can interleave other work. The buffer is the full geography, not a level of detail.

```ts
function buildSurfaceField(input: PlanetDefinition): Generator<void, Field>;
```

## createGasSampler

A sampler of gas colour at a direction, in linear RGB. Deterministic for a definition and independent of time.

```ts
function createGasSampler(value: GasGiantDefinition): (direction: Direction) => Direction;
```

## createGasWeatherBuilder

Build canonical half-float weather channels in bounded row batches. Call step until it returns the completed map. It holds four numeric channels, before the vortex warps that compress cloud filaments. Generated once during preparation, never in the render loop.

```ts
function createGasWeatherBuilder(input: GasGiantDefinition): {
    progress: () => number;
    step(rows?: number): GasWeatherMap | undefined;
};
```

## createPlanetBody

Create a body with every parameter resolved. Save the result, not the preset name.

```ts
function createPlanetBody(options: {
    id: string;
    seed: number;
    radius?: number;
    family?: PlanetFamily;
    gas?: GasPalette;
}): PlanetBody;
```

## Direction

A unit vector in the planet's frame, as [x, y, z]. North is +y.

```ts
type Direction = readonly [
    number,
    number,
    number
];
```

## Field

Packed solid geography. When present, `biomeWeights` stores eight bytes per texel in the same row order as `biomes`: snow, tundra, rock, desert, grass, forest, jungle, then one unused byte. The seven weights sum to about 255.

```ts
type Field = {
    width: number;
    height: number;
    pixels: Uint8Array<ArrayBuffer>;
    sampling?: 'linear' | 'cubic';
    biomes?: Uint8Array<ArrayBuffer>;
    biomeWeights?: Uint8Array<ArrayBuffer>;
    key?: string;
};
```

## GAS_PALETTES

Named gas palettes, used when a body is created. A saved gas body stores its resolved colours, not the name.

```ts
const GAS_PALETTES // literal table
```

Values: [src/config/gasGiants.ts](../src/config/gasGiants.ts).

## GasGiantDefinition

A complete versioned gas body: palette, bands, storms and seeds. It has no terrain or sea fields.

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

## generateGasMap

Generate a full gas appearance image synchronously from a validated definition.

```ts
function generateGasMap(definition: GasGiantDefinition): GasMap;
```

## generateSurfaceField

Generate the full canonical solid field synchronously. Run in a worker for interactive applications.

```ts
function generateSurfaceField(definition: PlanetDefinition): Field;
```

## isGasBody

Narrow a resolved body to a gas definition.

```ts
const isGasBody: (body: PlanetBody | StarBody) => body is GasGiantDefinition
```

## isStarBody

Narrow a resolved world body to a self-luminous star.

```ts
function isStarBody(body: PlanetBody | StarBody): body is StarBody;
```

## parsePlanetBody

Validate either a solid or a gas definition according to its kind discriminator.

```ts
function parsePlanetBody(value: unknown): PlanetBody;
```

## PLANET_FAMILIES

Supported solid generator families and their preset ranges.

```ts
const PLANET_FAMILIES // literal table
```

Values: [src/config/planetClimates.ts](../src/config/planetClimates.ts).

## PlanetBody

A resolved solid or gas definition; narrow with `isGasBody`.

```ts
type PlanetBody = PlanetDefinition | GasGiantDefinition;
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

A solid generator family. It sets ranges when a body is created; the resolved values are stored in the body.

```ts
type PlanetFamily = 'continental' | 'monsoon' | 'cold-steppe' | 'island' | 'alien';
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

Sample the unrounded surface at many unit directions in input order. Shares one terrain plan and bounds temporary storage even for large surveys.

```ts
function samplePlanetPoints(def: PlanetDefinition, points: readonly Direction[]): SurfaceSample[];
```

## StarBody

A self-luminous surface. Its seed drives the shader directly, without generator maps.

```ts
type StarBody = Readonly<{
    kind: 'star';
    seed: number;
    radius: number;
    color: string;
    intensity: number;
    corona: number;
    rays: number;
}>;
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
