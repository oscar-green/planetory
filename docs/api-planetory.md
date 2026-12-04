# planetory API

Describe a world, draw it, save it, and read its data. Start with the [guide](index.md).

Generated from the type declarations. Every export is listed alphabetically.

<!-- public-exports -->

## appliesTo

Whether a numeric or colour field applies to this kind; use it to filter controls.

```ts
const appliesTo: (field: {
    applies: Applies;
}, kind: KindId) => boolean
```

## BiomeName

One of the seven solid land biomes, in the order used by climate weights.

```ts
type BiomeName = (typeof BIOMES)[number];
```

## BIOMES

The channel order of blueprint biome weights.

```ts
const BIOMES: readonly [
    "snow",
    "tundra",
    "rock",
    "desert",
    "grass",
    "forest",
    "jungle"
]
```

## Blueprint

A solid or gas blueprint. Check `body` before accessing body-specific layers.

```ts
type Blueprint = SolidBlueprint | GasBlueprint;
```

## blueprintBuffers

Every typed array in a blueprint, to transfer it from a worker without copying.

```ts
function blueprintBuffers(blueprint: Blueprint): ArrayBuffer[];
```

## BlueprintGrid

Values at texel centres of an equirectangular grid, `channels` per texel.

```ts
type BlueprintGrid = {
    width: number;
    height: number;
    channels: number;
    data: Float32Array;
};
```

## BlueprintMoon

A moon's radius, orbit, phase and speed; lengths are multiples of planet radius.

```ts
type BlueprintMoon = {
    radius: number;
    orbit: number;
    phase: number;
    speed: number;
};
```

## BlueprintPreview

A coarse solid preview or a full gas blueprint. Solid previews omit drainage and weather.

```ts
type BlueprintPreview = SolidPreview | GasBlueprint;
```

## BlueprintRing

A ring band with seeded gaps; radii are multiples of planet radius.

```ts
type BlueprintRing = {
    inner: number;
    outer: number;
    opacity: number;
    color: string;
    gaps: {
        centre: number;
        width: number;
        depth: number;
    }[];
};
```

## BlueprintStorm

A storm: centre direction, angular radius (radians) and its strength. The sign of `turn` is its sense of rotation.

```ts
type BlueprintStorm = {
    centre: Direction;
    radius: number;
    turn: 1 | -1;
    strength: number;
    kind: 'cyclone' | 'low' | 'oval';
    size?: {
        east: number;
        north: number;
    };
};
```

## boundaryKind

The generator's own thresholds on the closing speed across a plate edge.

```ts
const boundaryKind: (convergence: number) => BoundaryKind
```

## BoundaryKind

The classification of a plate boundary's closing speed.

```ts
type BoundaryKind = 'convergent' | 'divergent' | 'transform';
```

## changeKind

Drop the overrides a kind does not take, for switching kinds without losing the rest.

```ts
function changeKind(world: WorldDescription, kind: KindId): WorldDescription;
```

## COLOR_FIELDS

Colour names, applicable bodies and whether edits can apply without generation.

```ts
const COLOR_FIELDS // literal table
```

Values: [src/world.ts](../src/world.ts).

## ColorField

Metadata for a colour control, including its body and live-edit flag.

```ts
type ColorField = Readonly<{
    key: string;
    label: string;
    group: 'land' | 'vegetation' | 'water' | 'sky' | 'night' | 'bands' | 'bodies';
    applies: Applies;
    live: boolean;
}>;
```

## ColorKey

A supported key inside `WorldDescription.colors`.

```ts
type ColorKey = (typeof COLOR_FIELDS)[number]['key'];
```

## configurePlanetory

Replace the realm's host adapters before construction. Pass `{}` to restore defaults. `surfaceWorker` supplies the module worker when a bundler cannot emit it; see the workers guide.

```ts
function configurePlanetory(value: PlanetoryOptions): void;
```

## createBlueprint

The layers of a world as plain data, computed with the renderer's own resolver, generator and seeded streams. Deterministic: one description always gives the same blueprint. `reuse` is a blueprint of a world with the same surface (for example one that differs only in moons, rings, axis tilt, sun or air): its surface layers are taken over instead of recomputed, so the call takes milliseconds. The result then shares those typed arrays with `reuse`. Any other `reuse` is ignored.

```ts
function createBlueprint(input: WorldDescription, options?: {
    reuse?: Blueprint;
}): Blueprint;
```

## createBlueprintPreview

A first look at a solid world in about a third of the time of `createBlueprint`: plates and climate exactly as the blueprint has them, the elevation only on their 256 x 128 grid (`height`), and no coastline, drainage or weather. Gas worlds are quick to build whole, so their preview is the full blueprint.

```ts
function createBlueprintPreview(input: WorldDescription): BlueprintPreview;
```

## createPlanetSystem

One planet with its air, clouds, moons, rings, sunlight and an optional star sky, built from a world description on a caller's renderer. The planet starts at the origin; move it with `scene.position`. The caller owns the camera and the clock. Await `ready`, then each frame call `update(camera, seconds)` followed by either `render(camera)` or your own `renderer.render` of a scene that contains `system.scene`. Call `dispose()` when done.

```ts
function createPlanetSystem(renderer: THREE.WebGLRenderer, world: WorldDescription, options: PlanetSystemOptions): PlanetSystem;
```

## DAY_SECONDS

Seconds of clock time per turn at spin 1.

```ts
const DAY_SECONDS = 2400
```

## GasBlueprint

Gas brightness, jets, storms and approximate wind, plus common placement and companion data.

```ts
type GasBlueprint = Common & {
    body: 'gas';
    bands: number;
    turbulence: number;
    contrast: number;
    brightness: BlueprintGrid;
    jets: {
        south: number;
        north: number;
        direction: 1 | -1;
        speed: number;
    }[];
    storms: BlueprintStorm[];
    wind: BlueprintWind;
};
```

## KindId

A supported authoring kind ID. Use `WORLD_KINDS` to present choices.

```ts
type KindId = (typeof WORLD_KINDS)[number]['id'];
```

## MAX_RING_BANDS

Maximum number of authored ring bands accepted by validation.

```ts
const MAX_RING_BANDS = 4
```

## newWorld

Create a validated world with the given kind and unsigned seed. Optional style must belong to that kind.

```ts
function newWorld(kind: KindId, seed?: number, style?: string): WorldDescription;
```

## NUMBER_FIELDS

Numeric field limits, units, labels, applicable bodies and live-edit flags.

```ts
const NUMBER_FIELDS // literal table
```

Values: [src/world.ts](../src/world.ts).

## NumberField

A numeric field. `live` fields change uniforms or companions only; others re-prepare the planet. `unit` is how the viewer shows the number.

```ts
type NumberField = Readonly<{
    key: string;
    label: string;
    help: string;
    group: 'climate' | 'surface' | 'night' | 'giant' | 'body' | 'moons';
    applies: Applies;
    min: number;
    max: number;
    step: number;
    live: boolean;
    integer?: boolean;
    unit?: string;
}>;
```

## NumberKey

A supported numeric override in a world description.

```ts
type NumberKey = (typeof NUMBER_FIELDS)[number]['key'];
```

## parseWorld

Validate and normalise a world description. Keys come out in a fixed order, colours in lower case. Errors name the first field at fault.

```ts
function parseWorld(value: unknown): WorldDescription;
```

## PlanetoryOptions

Host integration. Configure before constructing a system or surface.

```ts
type PlanetoryOptions = {
    developmentOption?: (name: string) => string | undefined;
    requestFrame?: (callback: FrameRequestCallback) => () => void;
    surfaceWorker?: () => Worker;
    diagnostics?: (name: string, value: unknown) => void;
};
```

## PlanetSystem

What createPlanetSystem returns: the three.js objects of one planet and the calls that drive it.

```ts
type PlanetSystem = {
    scene: THREE.Scene;
    root: THREE.Group;
    planet: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
    radius: number;
    readonly moons: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>[];
    readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial> | undefined;
    readonly resolved: ResolvedWorld;
    ready: Promise<void>;
    canApply(next: WorldDescription): boolean;
    canApplyLive(next: WorldDescription): boolean;
    apply(next: WorldDescription): void;
    update(camera: THREE.Camera, time: number): void;
    render(camera: THREE.Camera, target?: THREE.WebGLRenderTarget | null): void;
    dispose(): Promise<void> | undefined;
};
```

## PlanetSystemOptions

Required quality plus optional stars and precompiled live colour uniforms. Quality changes require a replacement system.

```ts
type PlanetSystemOptions = {
    quality: SurfaceQuality;
    sky?: boolean;
    liveColours?: boolean;
};
```

## Polylines

Polylines on the sphere. Line i runs over vertices starts[i] to starts[i + 1] - 1; `points` holds longitude and latitude per vertex, `values` one number per vertex, `tags` one number per line.

```ts
type Polylines = {
    points: Float32Array;
    values: Float32Array;
    starts: Uint32Array;
    tags: Float32Array;
};
```

## ResolvedWorld

Everything a planet system is built from, resolved from a description.

```ts
type ResolvedWorld = Readonly<{
    world: WorldDescription;
    body: PlanetBody;
    style: PlanetStyle;
    clouds: Rgb;
    sun: Rgb;
    moonTint?: Rgb;
    moons: number;
    moonSize: number;
    rings: readonly RingBand[];
    axisTilt: number;
    axisLongitude: number;
    spinRate: number;
    spinPhase: number;
    sunDirection: readonly [
        number,
        number,
        number
    ];
    defaults: Readonly<Record<NumberKey, number> & {
        colors: Record<ColorKey, string>;
    }>;
}>;
```

## resolveWorld

Resolve a description into the body the generator builds and the style the renderer wears.

```ts
function resolveWorld(input: WorldDescription): ResolvedWorld;
```

## RING_LIMITS

Accepted inner radius, outer radius and opacity ranges for ring bands.

```ts
const RING_LIMITS: {
    readonly inner: readonly [
        1.05,
        4
    ];
    readonly outer: readonly [
        1.1,
        4.5
    ];
    readonly opacity: readonly [
        0,
        1
    ];
}
```

## RingBand

One coloured annulus. Radii are planet-radius multiples; outer must exceed inner.

```ts
type RingBand = {
    inner: number;
    outer: number;
    opacity: number;
    color: string;
};
```

## sampleClimate

Temperature, moisture and biome weights at a direction, from a solid blueprint's climate grids.

```ts
function sampleClimate(blueprint: SolidBlueprint, at: Direction): {
    temperature: number;
    moisture: number;
    weights: Record<BiomeName, number>;
};
```

## sampleGrid

Bilinear value of channel `channel` at a direction; longitude wraps, latitude clamps.

```ts
function sampleGrid(source: BlueprintGrid, at: Direction, channel?: number): number;
```

## SolidBlueprint

Solid height, coastline, plate, climate, drainage and approximate weather layers, plus common placement data.

```ts
type SolidBlueprint = Common & {
    body: 'solid';
    seaLevel: number;
    landShare: number;
    height: BlueprintGrid;
    coastline: Polylines;
    plates: {
        count: number;
        centre: Float32Array;
        spin: Float32Array;
        continental: Uint8Array;
        owner: Uint8Array;
        outlines: Polylines;
        edges: Record<BoundaryKind, number>;
    };
    climate: {
        temperature: BlueprintGrid;
        moisture: BlueprintGrid;
        biomes: BlueprintGrid;
        seaIce: BlueprintGrid;
    };
    drainage: {
        rivers: Polylines;
        lakes: Polylines;
    };
    weather: {
        cloudCover: number;
        storminess: number;
        storms: BlueprintStorm[];
        wind: BlueprintWind;
    };
};
```

## SolidPreview

A solid world's first look (`createBlueprintPreview`): elevation on the 256 x 128 grid, plates and climate exactly as in the blueprint.

```ts
type SolidPreview = Common & {
    body: 'solid';
    preview: true;
    seaLevel: number;
    height: BlueprintGrid;
    plates: SolidBlueprint['plates'];
    climate: SolidBlueprint['climate'];
};
```

## SurfaceQuality

The three renderer tiers: low, medium and high. Canonical geography is identical on every tier.

```ts
type SurfaceQuality = 'low' | 'medium' | 'high';
```

## traceContours

Isolines of one channel of a grid at `level`, by marching squares with longitude wrapping; each line carries `tag`. Lines shorter than `minPoints` are dropped and vertices closer than a third of a texel are thinned.

```ts
function traceContours(source: BlueprintGrid, level: number, options?: {
    tag?: number;
    minPoints?: number;
    channel?: number;
}): Polylines;
```

## WORLD_KINDS

The supported kinds and their starting styles. Use these for menus rather than maintaining another list.

```ts
const WORLD_KINDS // literal table
```

Values: [src/kinds.ts](../src/kinds.ts).

## WorldDescription

The JSON-safe authoring input. Required format, version, kind and seed; other fields override kind defaults.

```ts
type WorldDescription = {
    format: typeof WORLD_FORMAT;
    version: typeof WORLD_VERSION;
    kind: KindId;
    style?: string;
    seed: number;
    rings?: RingBand[];
    colors?: Partial<Record<ColorKey, string>>;
} & Partial<Record<NumberKey, number>> & {
    liquid?: 'water' | 'tar';
};
```

## WorldError

An invalid world description; the message names the field and the rule.

```ts
class WorldError extends Error {
    constructor(message: string);
}
```

## worldFromJson

Parse and validate JSON text, bounded to 20,000 characters. Throws `WorldError` naming the first invalid field.

```ts
function worldFromJson(text: string): WorldDescription;
```

## worldFromParams

Read the compact form. Invalid parts are reported, not silently dropped.

```ts
function worldFromParams(q: URLSearchParams): WorldDescription;
```

## worldKind

Find a kind by string ID; returns undefined for unknown IDs.

```ts
function worldKind(id: string): WorldKind | undefined;
```

## WorldKind

A kind's ID, label, body family and starting styles.

```ts
type WorldKind = Readonly<{
    id: KindId;
    label: string;
    description: string;
    body: 'solid' | 'gas';
    family?: PlanetFamily;
    styles: readonly KindStyle[];
}>;
```

## worldToJson

The JSON text of a world: validated, fixed key order, overrides only.

```ts
function worldToJson(world: WorldDescription): string;
```

## worldToParams

Encode a validated world into URL parameters. Camera and renderer settings are not included. Unrelated URL parameters are ignored when decoding.

```ts
function worldToParams(world: WorldDescription): URLSearchParams;
```
