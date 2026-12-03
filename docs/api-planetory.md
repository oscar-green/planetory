# planetory API

World authoring, validation, blueprints and the ready-to-draw system.

These signatures are generated from the built declarations. Long GLSL string literals are shown as string. Named types in signatures are described on this page or in the other entry references. Internal implementation types remain available through inference; do not import private paths.

See [first planet](getting-started.md), [editing](editing.md), [Node generation](generator.md), [blueprints](blueprint.md) and [worker factories](workers.md) for executable examples.

## Most used

### Create a system

Give the system your renderer; wait for ready before drawing.

<!-- example: examples/smallest/main.js#L9-L12 -->
```js
const world = newWorld('islands', 42)
const system = createPlanetSystem(renderer, world, { quality: 'medium' })
camera.position.set(0, 0, system.radius * 3.5)
camera.lookAt(0, 0, 0)
```

[Full example](../examples/smallest/main.js).

### Describe a world

Choose a kind and seed, then add validated overrides.

<!-- example: examples/customize/worlds.js#L3-L12 -->
```js
export const islands = parseWorld({
  ...newWorld('islands', 42),
  warmth: 0.9,
  moisture: 0.65,
  seaLevel: 0.55,
  plates: 18,
  cloudCover: 0.3,
  moons: 2,
  colors: { ocean: '#13677e', forest: '#456842', clouds: '#fff4e0' },
})
```

[Full example](../examples/customize/worlds.js).

### Change it

The system checks every construction field and its colour program. The example host keeps the old picture until replacement is ready.

<!-- example: examples/editing/changes.js#L4-L10 -->
```js
next = parseWorld(next)
if (host.system.canApplyLive(next)) {
  host.system.apply(next)
} else {
  // replace keeps drawing the current system until the candidate's ready resolves.
  await host.replace(next, { liveColours: true })
}
```

[Full example](../examples/editing/changes.js).

### Save it

Serialize the recipe as JSON; load with worldFromJson.

<!-- example: examples/saving/main.js#L11-L15 -->
```js
const text = document.querySelector('#json')
text.value = worldToJson(world)
document.querySelector('#save').onclick = () => {
  text.value = worldToJson(world)
}
```

[Full example](../examples/saving/main.js).

### Dispose

Stop drawing, dispose the system, then release your renderer.

<!-- example: examples/smallest/main.js#L30-L32 -->
```js
renderer.setAnimationLoop(null)
void system.dispose()
renderer.dispose()
```

[Full example](../examples/smallest/main.js).

## All exports, alphabetically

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

## BLUEPRINT_FORMAT

The format marker carried by every blueprint.

```ts
const BLUEPRINT_FORMAT = "planetory-blueprint"
```

## BLUEPRINT_VERSION

The blueprint data format version.

```ts
const BLUEPRINT_VERSION = 1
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
const COLOR_FIELDS: readonly [
    {
        readonly key: "desert";
        readonly label: "Desert";
        readonly group: "land";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "tundra";
        readonly label: "Tundra";
        readonly group: "land";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "rock";
        readonly label: "Rock";
        readonly group: "land";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "snow";
        readonly label: "Snow and ice";
        readonly group: "land";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "grass";
        readonly label: "Grassland";
        readonly group: "vegetation";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "forest";
        readonly label: "Forest";
        readonly group: "vegetation";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "jungle";
        readonly label: "Jungle";
        readonly group: "vegetation";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "ocean";
        readonly label: "Deep sea";
        readonly group: "water";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "shallows";
        readonly label: "Shallow sea";
        readonly group: "water";
        readonly applies: "solid";
        readonly live: true;
    },
    {
        readonly key: "tar";
        readonly label: "Tar";
        readonly group: "water";
        readonly applies: "solid";
        readonly live: true;
    },
    {
        readonly key: "air";
        readonly label: "Atmosphere";
        readonly group: "sky";
        readonly applies: "solid";
        readonly live: false;
    },
    {
        readonly key: "clouds";
        readonly label: "Clouds";
        readonly group: "sky";
        readonly applies: "solid";
        readonly live: true;
    },
    {
        readonly key: "cities";
        readonly label: "City lights";
        readonly group: "night";
        readonly applies: "solid";
        readonly live: true;
    },
    {
        readonly key: "lava";
        readonly label: "Lava";
        readonly group: "night";
        readonly applies: "solid";
        readonly live: true;
    },
    {
        readonly key: "band1";
        readonly label: "Dark band";
        readonly group: "bands";
        readonly applies: "gas";
        readonly live: false;
    },
    {
        readonly key: "band2";
        readonly label: "Middle band";
        readonly group: "bands";
        readonly applies: "gas";
        readonly live: false;
    },
    {
        readonly key: "band3";
        readonly label: "Light band";
        readonly group: "bands";
        readonly applies: "gas";
        readonly live: false;
    },
    {
        readonly key: "band4";
        readonly label: "Brightest band";
        readonly group: "bands";
        readonly applies: "gas";
        readonly live: false;
    },
    {
        readonly key: "storm";
        readonly label: "Storms";
        readonly group: "bands";
        readonly applies: "gas";
        readonly live: false;
    },
    {
        readonly key: "sun";
        readonly label: "Sunlight";
        readonly group: "bodies";
        readonly applies: "any";
        readonly live: true;
    },
    {
        readonly key: "moons";
        readonly label: "Moons";
        readonly group: "bodies";
        readonly applies: "any";
        readonly live: true;
    }
]
```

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

Replace the realm's host adapters before construction. Pass `{}` to restore defaults. Factories supply module workers; see the workers guide.

```ts
function configurePlanetory(value: PlanetoryOptions): void;
```

Example from [examples/workers/main.js](../examples/workers/main.js):

<!-- example: examples/workers/main.js -->
```js
import { configurePlanetory, newWorld } from 'planetory'
import { show } from '../host.js'
// esbuild leaves these URLs intact. build.mjs emits each worker beside main.js.
configurePlanetory({
  // Exercise the optional tuning worker too; canonical geography is unchanged.
  developmentOption: name => ({ lookTuning: '1', 'p.valleys': '1.1' })[name],
  surfaceWorker: () => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }),
  tuningWorker: () => new Worker(new URL('./tuning.js', import.meta.url), { type: 'module' }),
})
await show(newWorld('continents', 7))
```

## createBlueprint

The layers of a world as plain data, computed with the renderer's own
resolver, generator and seeded streams. Deterministic: one description
always gives the same blueprint.

`reuse` is a blueprint of a world with the same surface (for example one
that differs only in moons, rings, axis tilt, sun or air): its surface
layers are taken over instead of recomputed, so the call takes
milliseconds. The result then shares those typed arrays with `reuse`.
Any other `reuse` is ignored.

```ts
function createBlueprint(input: WorldDescription, options?: {
    reuse?: Blueprint;
}): Blueprint;
```

Example from [examples/blueprint/worker.js](../examples/blueprint/worker.js):

<!-- example: examples/blueprint/worker.js -->
```js
import { createBlueprint, blueprintBuffers } from 'planetory'
self.onmessage = event => {
  const blueprint = createBlueprint(event.data)
  self.postMessage(blueprint, { transfer: blueprintBuffers(blueprint) })
}
```

## createBlueprintPreview

A first look at a solid world in about a third of the time of
`createBlueprint`: plates and climate exactly as the blueprint has them,
the elevation only on their 256 x 128 grid (`height`), and no coastline,
drainage or weather. Gas worlds are quick to build whole, so their preview
is the full blueprint.

```ts
function createBlueprintPreview(input: WorldDescription): BlueprintPreview;
```

## createPlanetSystem

One planet with its air, clouds, moons, rings, sunlight and an optional
star sky, built from a world description on a caller's renderer. The planet
sits at the origin; the caller owns the camera and the clock.

```ts
function createPlanetSystem(renderer: THREE.WebGLRenderer, world: WorldDescription, options: PlanetSystemOptions): {
    scene: THREE.Scene<THREE.Object3DEventMap>;
    root: THREE.Group<THREE.Object3DEventMap>;
    planet: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial, THREE.Object3DEventMap>;
    radius: number;
    readonly moons: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial, THREE.Object3DEventMap>[];
    readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial, THREE.Object3DEventMap> | undefined;
    readonly resolved: Readonly<{
        world: WorldDescription;
        body: PlanetBody;
        style: PlanetStyle;
        clouds: readonly [
            number,
            number,
            number
        ];
        sun: readonly [
            number,
            number,
            number
        ];
        moonTint?: readonly [
            number,
            number,
            number
        ];
        moons: number;
        moonSize: number;
        rings: readonly import("./world.js").RingBand[];
        axisTilt: number;
        axisLongitude: number;
        spinRate: number;
        spinPhase: number;
        sunDirection: readonly [
            number,
            number,
            number
        ];
        defaults: Readonly<Record<import("./world.js").NumberKey, number> & {
            colors: Record<import("./world.js").ColorKey, string>;
        }>;
    }>;
    ready: Promise<void>;
    canApply(next: WorldDescription): boolean;
    canApplyLive(next: WorldDescription): boolean;
    apply(next: WorldDescription): void;
    update(camera: THREE.Camera, time: number): void;
    render(camera: THREE.Camera, target?: THREE.WebGLRenderTarget | null): void;
    dispose(): Promise<void> | undefined;
};
```

Example from [examples/smallest/main.js](../examples/smallest/main.js):

<!-- example: examples/smallest/main.js -->
```js
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
const world = newWorld('islands', 42)
const system = createPlanetSystem(renderer, world, { quality: 'medium' })
camera.position.set(0, 0, system.radius * 3.5)
camera.lookAt(0, 0, 0)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)
await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})
document.querySelector('#status')?.replaceChildren('Ready')
addEventListener(
  'pagehide',
  () => {
    removeEventListener('resize', resize)
    renderer.setAnimationLoop(null)
    void system.dispose()
    renderer.dispose()
  },
  { once: true },
)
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

## hexFromLinear

#rrggbb from linear RGB, clamped to the displayable range.

```ts
function hexFromLinear(rgb: Rgb): string;
```

## kindBody

Return `solid` or `gas` for a known kind ID.

```ts
function kindBody(kind: KindId): 'solid' | 'gas';
```

## KindId

A supported authoring kind ID. Use `WORLD_KINDS` to present choices.

```ts
type KindId = (typeof WORLD_KINDS)[number]['id'];
```

## KindStyle

A starting point within a kind: how it is dressed, and optionally its climate.

```ts
type KindStyle = Readonly<{
    id: string;
    label: string;
    look?: PlanetLook;
    night: PlanetNight;
    grade: PlanetGrade;
    air: PlanetAir;
    gas?: GasLook;
    palette?: GasPalette;
    landPalette?: number;
    climate?: Readonly<{
        sea?: Range;
        warmth?: Range;
        moisture?: Range;
    }>;
}>;
```

## linearFromHex

Linear RGB from a #rrggbb colour.

```ts
function linearFromHex(hex: string): Rgb;
```

## LOOK_PARAMETERS

Cosmetic multipliers for development viewers. They apply only on pages opened
with `?lookTuning=1` in development builds, read as `p.<id>` from the address
bar when the shaders are built. Defaults retain the exact shader text.

```ts
const LOOK_PARAMETERS: readonly [
    {
        readonly id: "erosionStrength";
        readonly feature: "erosion";
        readonly label: "Erosion strength";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "erosionScale";
        readonly feature: "erosion";
        readonly label: "Gully frequency";
        readonly min: 0.25;
        readonly max: 3;
    },
    {
        readonly id: "rock";
        readonly feature: "erosion";
        readonly label: "Rock on ranges";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "snow";
        readonly feature: "erosion";
        readonly label: "Snow on ranges";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "rivers";
        readonly feature: "rivers";
        readonly label: "River visibility";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "lakes";
        readonly feature: "rivers";
        readonly label: "Lake visibility";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "valleys";
        readonly feature: "rivers";
        readonly label: "Valley depth";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "terrainShadow";
        readonly feature: "shadows";
        readonly label: "Mountain shadow strength";
        readonly min: 0;
        readonly max: 1.5;
    },
    {
        readonly id: "cloudCover";
        readonly feature: "weather";
        readonly label: "Cloud cover";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "weatherSpeed";
        readonly feature: "weather";
        readonly label: "Weather speed";
        readonly min: 0;
        readonly max: 5;
    },
    {
        readonly id: "cloudBrightness";
        readonly feature: "cloudlight";
        readonly label: "Cloud brightness";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "cloudShadow";
        readonly feature: "cloudlight";
        readonly label: "Cloud shadow strength";
        readonly min: 0;
        readonly max: 1.35;
    },
    {
        readonly id: "cloudRelief";
        readonly feature: "cloudlight";
        readonly label: "Cloud relief";
        readonly min: 0;
        readonly max: 4;
    },
    {
        readonly id: "glintSize";
        readonly feature: "ocean";
        readonly label: "Ocean glint size";
        readonly min: 0.2;
        readonly max: 4;
    },
    {
        readonly id: "glintBrightness";
        readonly feature: "ocean";
        readonly label: "Ocean glint brightness";
        readonly min: 0;
        readonly max: 4;
    },
    {
        readonly id: "seaDepth";
        readonly feature: "ocean";
        readonly label: "Sea colour depth";
        readonly min: 0.2;
        readonly max: 3;
    },
    {
        readonly id: "airDensity";
        readonly feature: "air";
        readonly label: "Air optical density";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "haze";
        readonly feature: "air";
        readonly label: "Disc haze";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "exposure";
        readonly feature: "lookdev";
        readonly label: "Sun exposure";
        readonly min: 0.1;
        readonly max: 3;
    },
    {
        readonly id: "saturation";
        readonly feature: "lookdev";
        readonly label: "Land saturation";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "landContrast";
        readonly feature: "lookdev";
        readonly label: "Land contrast";
        readonly min: 0.2;
        readonly max: 2;
    },
    {
        readonly id: "olive";
        readonly feature: "lookdev";
        readonly label: "Olive green grade";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "oceanLightness";
        readonly feature: "lookdev";
        readonly label: "Ocean grade lightness";
        readonly min: 0.2;
        readonly max: 2;
    },
    {
        readonly id: "oceanSaturation";
        readonly feature: "lookdev";
        readonly label: "Ocean grade saturation";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "coldShadow";
        readonly feature: "lookdev";
        readonly label: "Blue snow shadows";
        readonly min: 0;
        readonly max: 2;
    },
    {
        readonly id: "nightLights";
        readonly feature: "night";
        readonly label: "City night lights";
        readonly min: 0;
        readonly max: 5;
    },
    {
        readonly id: "gasContrast";
        readonly feature: "gassim";
        readonly label: "Gas band contrast";
        readonly min: 0.5;
        readonly max: 1.5;
    },
    {
        readonly id: "gasDetail";
        readonly feature: "gasflow";
        readonly label: "Gas fine detail";
        readonly min: 0;
        readonly max: 3;
    },
    {
        readonly id: "gasStorm";
        readonly feature: "gasflow";
        readonly label: "Gas storm strength";
        readonly min: 0;
        readonly max: 2;
    }
]
```

## LookParameter

Metadata for a development tuning multiplier. These multipliers are separate from saved worlds.

```ts
type LookParameter = (typeof LOOK_PARAMETERS)[number]['id'];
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

Example from [examples/customize/worlds.js](../examples/customize/worlds.js):

<!-- example: examples/customize/worlds.js -->
```js
import { newWorld, parseWorld } from 'planetory'

export const islands = parseWorld({
  ...newWorld('islands', 42),
  warmth: 0.9,
  moisture: 0.65,
  seaLevel: 0.55,
  plates: 18,
  cloudCover: 0.3,
  moons: 2,
  colors: { ocean: '#13677e', forest: '#456842', clouds: '#fff4e0' },
})
export const giant = parseWorld({
  ...newWorld('giant', 19),
  bands: 12,
  stormCount: 3,
  moons: 2,
  axisTilt: 28,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43', band2: '#ab8560', band3: '#dec49a', band4: '#fff0d2' },
})
```

## NUMBER_FIELDS

Numeric field limits, units, labels, applicable bodies and live-edit flags.

```ts
const NUMBER_FIELDS: readonly [
    {
        readonly key: "seaLevel";
        readonly label: "Sea level";
        readonly help: "Height of the sea; higher drowns more land.";
        readonly group: "climate";
        readonly applies: "solid";
        readonly min: 0.05;
        readonly max: 0.75;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "warmth";
        readonly label: "Temperature";
        readonly help: "Warmer worlds have less ice and more desert.";
        readonly group: "climate";
        readonly applies: "solid";
        readonly min: 0.4;
        readonly max: 1.3;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "moisture";
        readonly label: "Moisture";
        readonly help: "Wetter worlds grow forest and jungle.";
        readonly group: "climate";
        readonly applies: "solid";
        readonly min: 0.1;
        readonly max: 0.9;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "cloudCover";
        readonly label: "Cloud cover";
        readonly help: "Share of the sky under cloud.";
        readonly group: "climate";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "storms";
        readonly label: "Storminess";
        readonly help: "Size and number of cyclones.";
        readonly group: "climate";
        readonly applies: "solid";
        readonly min: 0.3;
        readonly max: 3;
        readonly step: 0.05;
        readonly live: false;
    },
    {
        readonly key: "plates";
        readonly label: "Plates";
        readonly help: "Number of tectonic plates; the seed decides where they lie.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 4;
        readonly max: 32;
        readonly step: 1;
        readonly live: false;
        readonly integer: true;
    },
    {
        readonly key: "ice";
        readonly label: "Glacier ice";
        readonly help: "Crevassed blue ice on snowfields and frozen seas.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "desert";
        readonly label: "Desert";
        readonly help: "Dry land as canyons, sand seas and salt flats.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "vegetation";
        readonly label: "Vegetation";
        readonly help: "How much of the biome map shows plant cover.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "dust";
        readonly label: "Dust storms";
        readonly help: "Drifting dust over dry land.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "airDensity";
        readonly label: "Air density";
        readonly help: "Thickness of the atmosphere; 1 is Earth-like.";
        readonly group: "surface";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 2.5;
        readonly step: 0.05;
        readonly live: false;
    },
    {
        readonly key: "cityLights";
        readonly label: "City lights";
        readonly help: "Lit cities along temperate coasts and lowlands.";
        readonly group: "night";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "lava";
        readonly label: "Lava";
        readonly help: "Glowing fissures on dry lowland.";
        readonly group: "night";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "lightning";
        readonly label: "Lightning";
        readonly help: "Flash rate inside thick storm cells.";
        readonly group: "night";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 3;
        readonly step: 0.05;
        readonly live: true;
    },
    {
        readonly key: "shallowGlow";
        readonly label: "Glowing shallows";
        readonly help: "Bioluminescent blooms over the shelves.";
        readonly group: "night";
        readonly applies: "solid";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "bands";
        readonly label: "Bands";
        readonly help: "Number of cloud bands.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 4;
        readonly max: 32;
        readonly step: 1;
        readonly live: false;
        readonly integer: true;
    },
    {
        readonly key: "turbulence";
        readonly label: "Turbulence";
        readonly help: "How much the bands fold and mix.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "contrast";
        readonly label: "Band contrast";
        readonly help: "Contrast between neighbouring bands.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0.5;
        readonly max: 1.5;
        readonly step: 0.01;
        readonly live: false;
    },
    {
        readonly key: "stormCount";
        readonly label: "Storms";
        readonly help: "Number of long-lived storms; the seed decides where they sit.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0;
        readonly max: 10;
        readonly step: 1;
        readonly live: false;
        readonly integer: true;
    },
    {
        readonly key: "streaks";
        readonly label: "Fine streaks";
        readonly help: "Thin streaks and curls along the bands.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "haze";
        readonly label: "Haze";
        readonly help: "Ice-giant haze that softens the bands.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "glow";
        readonly label: "Night glow";
        readonly help: "Heat glow on the night side.";
        readonly group: "giant";
        readonly applies: "gas";
        readonly min: 0;
        readonly max: 1;
        readonly step: 0.01;
        readonly live: true;
    },
    {
        readonly key: "axisTilt";
        readonly label: "Axis tilt";
        readonly help: "Tilt of the spin axis; rings and moons follow it.";
        readonly group: "body";
        readonly applies: "any";
        readonly min: 0;
        readonly max: 90;
        readonly step: 1;
        readonly live: true;
        readonly unit: "°";
    },
    {
        readonly key: "spin";
        readonly label: "Spin speed";
        readonly help: "Turns per day; 1 is one turn every 40 minutes of clock time.";
        readonly group: "body";
        readonly applies: "any";
        readonly min: 0;
        readonly max: 20;
        readonly step: 0.1;
        readonly live: true;
        readonly unit: "×";
    },
    {
        readonly key: "sunAzimuth";
        readonly label: "Sun direction";
        readonly help: "Where the sun stands around the planet: 0° faces you, 90° lights it from the right.";
        readonly group: "body";
        readonly applies: "any";
        readonly min: -180;
        readonly max: 180;
        readonly step: 1;
        readonly live: true;
        readonly unit: "°";
    },
    {
        readonly key: "sunElevation";
        readonly label: "Sun height";
        readonly help: "How far above or below the view the sun stands.";
        readonly group: "body";
        readonly applies: "any";
        readonly min: -80;
        readonly max: 80;
        readonly step: 1;
        readonly live: true;
        readonly unit: "°";
    },
    {
        readonly key: "moons";
        readonly label: "Moons";
        readonly help: "Number of moons; their size and orbit follow the seed.";
        readonly group: "moons";
        readonly applies: "any";
        readonly min: 0;
        readonly max: 4;
        readonly step: 1;
        readonly live: true;
        readonly integer: true;
    },
    {
        readonly key: "moonSize";
        readonly label: "Moon size";
        readonly help: "Multiplies every moon’s seeded size.";
        readonly group: "moons";
        readonly applies: "any";
        readonly min: 0.5;
        readonly max: 2.5;
        readonly step: 0.05;
        readonly live: true;
        readonly unit: "×";
    }
]
```

## NumberField

A numeric field. `live` fields change uniforms or companions only; others
re-prepare the planet. `unit` is how the viewer shows the number.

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

Validate and normalise a world description. Keys come out in a fixed order,
colours in lower case. Errors name the first field at fault.

```ts
function parseWorld(value: unknown): WorldDescription;
```

## PLANET_FEATURES

Renderer features in the order a viewer lists them. All are on; in
development builds `?planetOff=<id>,...` (or `all`) switches them off when
the shaders are built.

```ts
const PLANET_FEATURES: readonly Readonly<{
    id: PlanetFeature;
    group: string;
    label: string;
    description: string;
}>[]
```

## PLANET_RADIUS

The planet's sphere radius in scene units, before its presentation scale.

```ts
const PLANET_RADIUS = 10
```

## PlanetFeature

Planet presentation features that can be switched off for comparison.

```ts
type PlanetFeature = 'gassim' | 'gasflow' | 'weather' | 'cloudlight' | 'ocean' | 'air' | 'lookdev' | 'cost' | 'limbfix' | 'erosion' | 'rivers' | 'shadows' | 'night';
```

## PlanetGrade

Presentation colour-grade controls; these do not change canonical geography.

```ts
type PlanetGrade = Readonly<{
    chroma: number;
    contrast: number;
    olive: number;
    tint: readonly [
        number,
        number,
        number
    ];
    ocean: readonly [
        number,
        number
    ];
    fill: readonly [
        number,
        number,
        number
    ];
    coldShadow: number;
    exposure: number;
    ochre: number;
    harmony: readonly [
        number,
        number
    ];
}>;
```

## PlanetoryOptions

Host integration. Configure before constructing a system or surface.

```ts
type PlanetoryOptions = {
    developmentOption?: (name: string) => string | undefined;
    requestFrame?: (callback: FrameRequestCallback) => () => void;
    surfaceWorker?: () => Worker;
    tuningWorker?: () => Worker;
    diagnostics?: (name: string, value: unknown) => void;
};
```

## PlanetSystem

The owned scene, readiness promise, clock update, render and disposal returned by createPlanetSystem. Use canApplyLive(next) before apply(next); it checks construction fields and colour support. The older canApply(next) checks only colour-program support.

```ts
type PlanetSystem = ReturnType<typeof createPlanetSystem>;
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

Polylines on the sphere. Line i runs over vertices starts[i] to
starts[i + 1] - 1; `points` holds longitude and latitude per vertex,
`values` one number per vertex, `tags` one number per line.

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

Isolines of one channel of a grid at `level`, by marching squares with
longitude wrapping; each line carries `tag`. Lines shorter than `minPoints`
are dropped and vertices closer than a third of a texel are thinned.

```ts
function traceContours(source: BlueprintGrid, level: number, options?: {
    tag?: number;
    minPoints?: number;
    channel?: number;
}): Polylines;
```

## WORLD_FORMAT

The required world-description format marker.

```ts
const WORLD_FORMAT = "planetory-world"
```

## WORLD_KINDS

The supported kinds and their starting styles. Use these for menus rather than maintaining another list.

```ts
const WORLD_KINDS: readonly [
    {
        readonly id: "continents";
        readonly label: "Continents";
        readonly description: "Temperate continents with a mixed climate.";
        readonly body: "solid";
        readonly family: "continental";
        readonly styles: readonly [
            {
                readonly id: "wild";
                readonly label: "Wild";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
            },
            {
                readonly id: "lit";
                readonly label: "Lit at night";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
            }
        ];
    },
    {
        readonly id: "monsoon";
        readonly label: "Monsoon";
        readonly description: "Warm, wet and lush, with heavy storms.";
        readonly body: "solid";
        readonly family: "monsoon";
        readonly styles: readonly [
            {
                readonly id: "lush";
                readonly label: "Lush";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
            }
        ];
    },
    {
        readonly id: "steppe";
        readonly label: "Cold steppe";
        readonly description: "Ice caps over dry, cold plains.";
        readonly body: "solid";
        readonly family: "cold-steppe";
        readonly styles: readonly [
            {
                readonly id: "khaki";
                readonly label: "Khaki";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
            }
        ];
    },
    {
        readonly id: "islands";
        readonly label: "Ocean islands";
        readonly description: "Mostly sea, with fragmented coasts.";
        readonly body: "solid";
        readonly family: "island";
        readonly styles: readonly [
            {
                readonly id: "sunny";
                readonly label: "Sunny";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
            },
            {
                readonly id: "stormy";
                readonly label: "Stormy";
                readonly look: Readonly<{
                    liquid: "water" | "tar";
                    cloudTint: readonly [
                        number,
                        number,
                        number
                    ];
                    cloudAmount: number;
                    storminess: number;
                    dust: number;
                    glacial: number;
                    vegetation: number;
                    desert: number;
                }>;
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly climate: {
                    readonly sea: readonly [
                        0.56,
                        0.62
                    ];
                    readonly warmth: readonly [
                        1.06,
                        1.14
                    ];
                    readonly moisture: readonly [
                        0.64,
                        0.74
                    ];
                };
            }
        ];
    },
    {
        readonly id: "alien";
        readonly label: "Alien biosphere";
        readonly description: "Vegetation in unearthly colours.";
        readonly body: "solid";
        readonly family: "alien";
        readonly styles: readonly [
            {
                readonly id: "teal";
                readonly label: "Teal";
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly landPalette: 1;
            },
            {
                readonly id: "violet";
                readonly label: "Violet";
                readonly look: Readonly<{
                    liquid: "water" | "tar";
                    cloudTint: readonly [
                        number,
                        number,
                        number
                    ];
                    cloudAmount: number;
                    storminess: number;
                    dust: number;
                    glacial: number;
                    vegetation: number;
                    desert: number;
                }>;
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly landPalette: 0;
            }
        ];
    },
    {
        readonly id: "desert";
        readonly label: "Hot desert";
        readonly description: "Dust storms, tar basins and lava fissures.";
        readonly body: "solid";
        readonly family: "continental";
        readonly styles: readonly [
            {
                readonly id: "tar";
                readonly label: "Tar and lava";
                readonly look: Readonly<{
                    liquid: "water" | "tar";
                    cloudTint: readonly [
                        number,
                        number,
                        number
                    ];
                    cloudAmount: number;
                    storminess: number;
                    dust: number;
                    glacial: number;
                    vegetation: number;
                    desert: number;
                }>;
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly landPalette: 1;
                readonly climate: {
                    readonly sea: readonly [
                        0.22,
                        0.3
                    ];
                    readonly warmth: readonly [
                        1.2,
                        1.3
                    ];
                    readonly moisture: readonly [
                        0.12,
                        0.2
                    ];
                };
            }
        ];
    },
    {
        readonly id: "ice";
        readonly label: "Ice world";
        readonly description: "Glaciers, crevasses and frozen seas.";
        readonly body: "solid";
        readonly family: "cold-steppe";
        readonly styles: readonly [
            {
                readonly id: "glacier";
                readonly label: "Glacier";
                readonly look: Readonly<{
                    liquid: "water" | "tar";
                    cloudTint: readonly [
                        number,
                        number,
                        number
                    ];
                    cloudAmount: number;
                    storminess: number;
                    dust: number;
                    glacial: number;
                    vegetation: number;
                    desert: number;
                }>;
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly climate: {
                    readonly sea: readonly [
                        0.36,
                        0.44
                    ];
                    readonly warmth: readonly [
                        0.5,
                        0.6
                    ];
                    readonly moisture: readonly [
                        0.36,
                        0.46
                    ];
                };
            }
        ];
    },
    {
        readonly id: "dark";
        readonly label: "Dark cold world";
        readonly description: "Dim, dry and cold, under sulphur haze.";
        readonly body: "solid";
        readonly family: "alien";
        readonly styles: readonly [
            {
                readonly id: "sulphur";
                readonly label: "Sulphur haze";
                readonly look: Readonly<{
                    liquid: "water" | "tar";
                    cloudTint: readonly [
                        number,
                        number,
                        number
                    ];
                    cloudAmount: number;
                    storminess: number;
                    dust: number;
                    glacial: number;
                    vegetation: number;
                    desert: number;
                }>;
                readonly night: Readonly<{
                    lightning: number;
                    lava: number;
                    shallows: readonly [
                        number,
                        number,
                        number
                    ];
                    shallowsStrength: number;
                    cities: number;
                }>;
                readonly grade: Readonly<{
                    chroma: number;
                    contrast: number;
                    olive: number;
                    tint: readonly [
                        number,
                        number,
                        number
                    ];
                    ocean: readonly [
                        number,
                        number
                    ];
                    fill: readonly [
                        number,
                        number,
                        number
                    ];
                    coldShadow: number;
                    exposure: number;
                    ochre: number;
                    harmony: readonly [
                        number,
                        number
                    ];
                }>;
                readonly air: Readonly<{
                    scatter: readonly [
                        number,
                        number,
                        number
                    ];
                    twilight: readonly [
                        number,
                        number,
                        number
                    ];
                    density: number;
                    height: number;
                    aerosol: "earth" | "alien" | "dust";
                }>;
                readonly landPalette: 1;
                readonly climate: {
                    readonly sea: readonly [
                        0.22,
                        0.3
                    ];
                    readonly warmth: readonly [
                        0.7,
                        0.8
                    ];
                    readonly moisture: readonly [
                        0.15,
                        0.25
                    ];
                };
            }
        ];
    },
    {
        readonly id: "giant";
        readonly label: "Banded giant";
        readonly description: "Gas giant with storms and folded bands.";
        readonly body: "gas";
        readonly styles: readonly [
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>,
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>,
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>
        ];
    },
    {
        readonly id: "ice-giant";
        readonly label: "Ice giant";
        readonly description: "Soft, hazy gas giant with faint bands.";
        readonly body: "gas";
        readonly styles: readonly [
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>,
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>
        ];
    },
    {
        readonly id: "hot-giant";
        readonly label: "Hot giant";
        readonly description: "Gas giant glowing on its night side.";
        readonly body: "gas";
        readonly styles: readonly [
            Readonly<{
                id: string;
                label: string;
                look?: PlanetLook;
                night: PlanetNight;
                grade: PlanetGrade;
                air: PlanetAir;
                gas?: GasLook;
                palette?: GasPalette;
                landPalette?: number;
                climate?: Readonly<{
                    sea?: Range;
                    warmth?: Range;
                    moisture?: Range;
                }>;
            }>
        ];
    }
]
```

## WORLD_VERSION

The supported authoring format version.

```ts
const WORLD_VERSION = 1
```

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

Example from [examples/saving/main.js](../examples/saving/main.js):

<!-- example: examples/saving/main.js -->
```js
import { newWorld, worldFromJson, worldToJson, worldFromParams, worldToParams, WorldError } from 'planetory'
import { show } from '../host.js'
let world = newWorld('islands', 42)
const error = document.querySelector('#error')
try {
  if (new URLSearchParams(location.search).has('kind')) world = worldFromParams(new URLSearchParams(location.search))
} catch (problem) {
  error.textContent = problem.message
}
const host = await show(world)
const text = document.querySelector('#json')
text.value = worldToJson(world)
document.querySelector('#save').onclick = () => {
  text.value = worldToJson(world)
}
document.querySelector('#load').onclick = async () => {
  try {
    const next = worldFromJson(text.value)
    await host.replace(next)
    world = next
    error.textContent = ''
  } catch (problem) {
    error.textContent = problem instanceof WorldError ? problem.message : String(problem)
  }
}
document.querySelector('#address').onclick = () => {
  const query = worldToParams(world)
  query.set('mute', '1')
  history.replaceState(null, '', `?${query}`)
}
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
