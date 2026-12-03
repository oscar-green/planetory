# planetory/parts API

Advanced entry. You own scene ordering, readiness, clocks and disposal. Start with the high-level system unless you need these pieces.

These signatures are generated from the built declarations. Long GLSL string literals are shown as string. Named types in signatures are described on this page or in the other entry references. Internal implementation types remain available through inference; do not import private paths.

See [first planet](getting-started.md), [editing](editing.md), [Node generation](generator.md), [blueprints](blueprint.md) and [worker factories](workers.md) for executable examples.

## Most used

### Create a surface

Advanced: you own the scene, camera, clock, preparation and disposal. This example omits companions and sky. body and style come from resolveWorld below.

<!-- example: examples/parts/main.js#L14-L19 -->
```js
const view = createSurfaceView(12, body, { uniforms: {}, declarations: '', enabled: false }, { quality: 'medium', style })
const request = requestPlanetPixels(body, style.air)
view.install(await request.data)
await view.prepare?.(renderer, 0)
view.mesh.visible = true
scene.add(view.mesh)
```

[Full example](../examples/parts/main.js).

### Describe a world

Use the main entry to resolve a user-facing recipe into canonical body and drawing style.

<!-- example: examples/parts/main.js#L12-L13 -->
```js
const world = newWorld('islands', 42)
const { body, style } = resolveWorld(world)
```

[Full example](../examples/parts/main.js).

### Change it

Update lighting and time before each draw. For a different body, prepare a replacement surface and dispose the old one; use the main system and canApplyLive for full world edits.

<!-- example: examples/parts/main.js#L29-L32 -->
```js
renderer.setAnimationLoop(time => {
  view.update(sun, towardViewer, time / 1000)
  renderer.render(scene, camera)
})
```

[Full example](../examples/parts/main.js).

### Save it

Save the world recipe through the main entry, never textures or mesh state.

<!-- example: examples/parts/main.js#L33-L34 -->
```js
// Save the world recipe, never the transient textures or mesh.
const saved = worldToJson(world)
```

[Full example](../examples/parts/main.js).

### Dispose

Cancel unfinished generation, remove the mesh and release the owned surface resources.

<!-- example: examples/parts/main.js#L40-L45 -->
```js
renderer.setAnimationLoop(null)
removeEventListener('resize', resize)
request.cancel()
scene.remove(view.mesh)
void view.dispose()
renderer.dispose()
```

[Full example](../examples/parts/main.js).

[Run the surface example](../examples/parts/index.html?mute=1).

## All exports, alphabetically

<!-- public-exports -->

## addPreparationLights

Add the supplied visible-scene light layout to a staging scene for shader preparation.

```ts
function addPreparationLights(source: THREE.Scene, staging: THREE.Scene): void;
```

## buildLandMaps

Every land map on one thread; the worker splits the horizon bake across helpers instead.

```ts
function buildLandMaps(field: Uint8Array, biomes: Uint8Array, width: number, height: number, sea: number, seed: number, valleyStrength?: number): {
    version: number;
    rivers: Uint8Array<ArrayBuffer>;
    water: Uint8Array<ArrayBuffer>;
    light: Uint8Array<ArrayBuffer>;
};
```

Example from [examples/workers/tuning.js](../examples/workers/tuning.js):

<!-- example: examples/workers/tuning.js -->
```js
import { buildLandMaps } from 'planetory/parts'
self.onmessage = ({ data: r }) => {
  try {
    self.postMessage({ land: buildLandMaps(r.field, r.biomes, r.width, r.height, r.sea, r.seed, r.valleyStrength) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
```

## CELESTIAL_EMITTER_LAYER

Deliberate HDR emitters: sun and atmosphere limbs.

```ts
const CELESTIAL_EMITTER_LAYER = 3
```

## CHEAP_STEP_BUDGET_MS

CPU-only steps share one yielded slot while it stays under this budget.

```ts
const CHEAP_STEP_BUDGET_MS = 4
```

## compileForTarget

Start asynchronous shader compilation against a render target while the application continues rendering.

```ts
function compileForTarget(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, object: THREE.Object3D, camera: THREE.Camera, scene?: THREE.Scene): Promise<THREE.Object3D<THREE.Object3DEventMap>>;
```

## createCelestialGlow

Draws a sky scene at reduced density and adds a bloom of the objects on the
emitter layer, hidden behind those on the occluder layer.

```ts
function createCelestialGlow(renderer: THREE.WebGLRenderer, options: GlowOptions): {
    render(sky: THREE.Scene, camera: THREE.Camera, destination: THREE.WebGLRenderTarget | null): void;
    dispose(): void;
};
```

## createFramePreparation

Run one preparation step after a rendered frame, yielding between GPU jobs.
Steps marked cheap (CPU construction, never upload/compile/draw) continue in
the current slot while it is under budget instead of spending a frame each.

```ts
function createFramePreparation(clock?: typeof requestFrame): {
    step<T>(work: () => T | Promise<T>, options?: {
        cheap?: boolean;
    }): Promise<T>;
    cancel(): void;
};
```

## createGasSim

Bakes in yielded preparation slices before the surface becomes visible.
The owning view cancels pending slices on disposal; asynchronous shader
compilation settles before its resources are released.

```ts
function createGasSim(definition: GasGiantDefinition, shared: Uniforms, tier: SurfaceQuality, flow: boolean): {
    uniforms: {
        uGasSimColour: {
            value: THREE.Texture | null;
        };
        uGasSimReady: {
            value: number;
        };
        uGasSimTime: {
            value: number;
        };
        uGasSimFlow: {
            value: THREE.Vector4;
        };
        uSimJets: {
            value: THREE.Vector4;
        };
    };
    stats: {
        bakeMs: number;
        maxSliceMs: number;
        passes: number;
        memoryBytes: number;
        mapFormat: string;
        status: string;
    };
    prepare: (renderer: THREE.WebGLRenderer) => Promise<void>;
    cancel(): void;
    update(time: number): void;
    dispose(afterSettled?: () => void): Promise<void> | undefined;
};
```

## createMoon

One moon, drawing from the moon stream in a fixed order so a seed always gives the same moons.

```ts
function createMoon(options: {
    planetRadius: number;
    random: () => number;
    seed: number;
    index: number;
    shadows: VicinityShadows;
    shadowsEnabled: boolean;
    ringed: boolean;
    ringOuter?: number;
    deferTexture?: boolean;
    size?: number;
    tint?: THREE.Color;
}): {
    mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial, THREE.Object3DEventMap>;
    texture: THREE.DataTexture;
    recipe: {
        terrainSeed: number;
        detailSeed: number;
        mariaSeed: number;
        mariaLevel: number;
        craters: {
            u: number;
            v: number;
            radius: number;
            depth: number;
        }[];
        tint: {
            r: number;
            g: number;
            b: number;
        };
    };
    radius: number;
    orbitRadius: number;
    speed: number;
    phase: number;
};
```

## createRing

Build a seeded single ring mesh and texture for advanced composition. The caller disposes its resources.

```ts
function createRing(planetRadius: number, random: () => number, vicinityShadows: VicinityShadows, shadowsEnabled: boolean): THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial, THREE.Object3DEventMap>;
```

## createSurfaceView

Build a surface mesh and its GPU resources. Install worker data, await prepare, update sun/view/time, and dispose the view when done.

```ts
function createSurfaceView(radius: number, body: PlanetBody, shadows: {
    uniforms: Record<string, THREE.IUniform>;
    declarations: string;
    enabled: boolean;
}, options: {
    quality: SurfaceQuality;
    style?: PlanetStyle;
}): {
    mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial, THREE.Object3DEventMap>;
    prepare: ((renderer: THREE.WebGLRenderer, time?: number) => Promise<void>) | undefined;
    cancelPreparation: (() => void) | (() => void) | undefined;
    install(data: PlanetPixels): THREE.Texture<unknown, THREE.TextureEventMap>[];
    update(sun: THREE.Vector3, towardViewer: THREE.Vector3, time: number): void;
    dispose(): Promise<void> | undefined;
};
```

## createVicinityShadows

Create uniforms for planet, moon and ring shadowing. Keep positions and radii updated in the host's frame.

```ts
function createVicinityShadows(): {
    uSunDirection: {
        value: THREE.Vector3;
    };
    uPlanetCenter: {
        value: THREE.Vector3;
    };
    uPlanetRadius: {
        value: number;
    };
    uRingNormal: {
        value: THREE.Vector3;
    };
    uRingInner: {
        value: number;
    };
    uRingOuter: {
        value: number;
    };
    uRingDensity: {
        value: number;
    };
    uRingTexture: {
        value: THREE.Texture;
    };
    uMoonA: {
        value: THREE.Vector4;
    };
    uMoonB: {
        value: THREE.Vector4;
    };
};
```

## createWeatherSim

Owns the wind and a ring of three snapshots. The two around the current time
are shown; the next one is drawn one cube face per frame ahead of need, so
steady play never renders a whole snapshot in one frame.

```ts
function createWeatherSim(options: {
    seed: number;
    coverage: number;
    storminess: number;
    cloudSeed: THREE.Vector3;
    noise: THREE.Texture;
}): {
    uniforms: {
        uWeatherVelocity: {
            value: THREE.Texture;
        };
        uWeatherA: {
            value: THREE.Texture;
        };
        uWeatherB: {
            value: THREE.Texture;
        };
        uWeatherNear: {
            value: THREE.Texture;
        };
        uWeatherMix: {
            value: number;
        };
    };
    prepare(renderer: THREE.WebGLRenderer): Promise<void>;
    cancel(): void;
    setTime(value: number): void;
    render(renderer: THREE.WebGLRenderer, faces?: number): void;
    dispose(afterSettled?: () => void): Promise<void> | undefined;
};
```

## defaultPlanetStyle

The plain style of any body: its family's first style, or for a gas giant the
style of the palette it was created with.

```ts
function defaultPlanetStyle(body: PlanetBody): PlanetStyle;
```

## drawPreparedScene

Exercise actual programs/vertex uploads during transit without revealing the
prepared scene. Scissoring also covers the canvas's distinct output variant.

```ts
function drawPreparedScene(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, scene: THREE.Scene, camera: THREE.Camera): void;
```

## EMPTY_RING_TEXTURE

Shared empty ring texture for a system without rings. Do not dispose this shared fallback yourself.

```ts
const EMPTY_RING_TEXTURE: THREE.DataTexture
```

## forgeCraters

GLSL source for analytic crater shape and gradient functions used by moon shaders.

```ts
const forgeCraters: string
```

## forgeNoise

GLSL source for arithmetic noise and analytic derivatives used by surface shaders.

```ts
const forgeNoise: string
```

## gasAppearanceSampling

Storms, bands and palette remain continuous. The twelve fixed noise octaves
are prepared once in a numeric texture instead of rehashed for every pixel.

```ts
const gasAppearanceSampling: string
```

## gasAppearanceUniforms

Resolved definition only: no preset lookup, camera state or new weather identity.

```ts
function gasAppearanceUniforms(definition: GasGiantDefinition): {
    uGasSettings: {
        value: Vector3;
    };
    uGasPalette: {
        value: Color[];
    };
    uGasStormCount: {
        value: number;
    };
    uGasStormNormal: {
        value: Vector3[];
    };
    uGasStormTangent: {
        value: Vector3[];
    };
    uGasStormBitangent: {
        value: Vector3[];
    };
    uGasStormShape: {
        value: Vector3[];
    };
};
```

## generateMoonPixels

Generate a moon texture's pixel data synchronously from its recipe.

```ts
function generateMoonPixels(recipe: MoonTextureRecipe): MoonPixels;
```

## generatePlanetPixels

A whole field on this thread. No graphics-quality input: this data is the construction geography.

```ts
function generatePlanetPixels(input: PlanetBody): PlanetPixels;
```

## installPlanetSurfaceWorker

Install the surface-worker message protocol in the current worker. Supply a factory for nested helpers when bundling workers yourself.

```ts
function installPlanetSurfaceWorker(helperFactory?: () => Worker): void;
```

Example from [examples/workers/surface.js](../examples/workers/surface.js):

<!-- example: examples/workers/surface.js -->
```js
import { installPlanetSurfaceWorker } from 'planetory/parts'
// The same bundle serves the main surface worker and its nested helpers.
installPlanetSurfaceWorker(() => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }))
```

## KindId

A supported world kind ID; also exported by the main entry.

```ts
type KindId = (typeof WORLD_KINDS)[number]['id'];
```

## kindStyle

Select a kind's named style, falling back to its first style.

```ts
function kindStyle(kind: WorldKind, style?: string): KindStyle;
```

## Moon

A moon mesh, texture, radius and seeded orbit parameters. The host owns cleanup.

```ts
type Moon = ReturnType<typeof createMoon>;
```

## MOON_CHANCE

Default probability threshold for hosts choosing a first moon; high-level worlds use explicit counts.

```ts
const MOON_CHANCE = 0.62
```

## MOON_SECOND_CHANCE

Default probability threshold for hosts choosing a second moon.

```ts
const MOON_SECOND_CHANCE = 0.35
```

## moonLayout

Where a moon orbits and how big it is, drawn from the moon stream in the
fixed order a seed always gives the same moons with. Plain numbers, in the
units of `planetRadius`; the texture recipe consumes its share of the stream.

```ts
function moonLayout(options: {
    planetRadius: number;
    random: () => number;
    index: number;
    ringed: boolean;
    ringOuter?: number;
    size?: number;
    tint?: {
        r: number;
        g: number;
        b: number;
    };
}): {
    radius: number;
    seeded: {
        r: number;
        g: number;
        b: number;
    };
    recipe: {
        terrainSeed: number;
        detailSeed: number;
        mariaSeed: number;
        mariaLevel: number;
        craters: {
            u: number;
            v: number;
            radius: number;
            depth: number;
        }[];
        tint: {
            r: number;
            g: number;
            b: number;
        };
    };
    orbitRadius: number;
    speed: number;
    phase: number;
};
```

## MoonTextureRecipe

Seeded inputs and dimensions for procedural moon texture generation.

```ts
type MoonTextureRecipe = ReturnType<typeof createMoonTextureRecipe>;
```

## PLANET_MOON_SALT

Independent random-stream salt for companion moon layouts.

```ts
const PLANET_MOON_SALT = 668265263
```

## PLANET_RING_SALT

Independent random-stream salt for ring layouts.

```ts
const PLANET_RING_SALT = 1542469173
```

## PlanetPixels

Canonical geography plus worker-prepared cosmetic air (never cached) and land maps (cached beside it).

```ts
type PlanetPixels = CanonicalPixels & {
    air?: Uint16Array<ArrayBuffer>;
    airKey?: string;
    land?: LandMaps;
};
```

## PlanetStyle

How a world is dressed, apart from its geography: surface character, night
side, colour grade and air. Presentation only. The renderer never chooses a
style from a world's identity; its caller resolves one and passes it in.

```ts
type PlanetStyle = Readonly<{
    look: PlanetLook;
    night: PlanetNight;
    grade: PlanetGrade;
    air: PlanetAir;
    gas: GasLook;
    colours?: StyleColours;
}>;
```

## readSurfaceCache

Read and validate cached canonical planet pixels. Missing or unavailable storage returns undefined.

```ts
function readSurfaceCache(body: PlanetBody): Promise<PlanetPixels | undefined>;
```

## requestMoonPixels

Request moon pixels asynchronously, using the shared worker loader when available.

```ts
function requestMoonPixels(recipe: MoonTextureRecipe): {
    data: Promise<MoonPixels>;
    cancel(): void;
};
```

## requestPlanetPixels

A world's canonical pixels; solid worlds dressed in `air` also get its scattering tables.

```ts
function requestPlanetPixels(body: PlanetBody, air?: PlanetAir): {
    data: Promise<PlanetPixels>;
    cancel(): void;
    key: string;
};
```

## requestPlanetPixelsTimed

Preparation benches: the real worker path, with the worker's per-phase timing.

```ts
function requestPlanetPixelsTimed(body: PlanetBody, air?: PlanetAir): {
    timing: () => SurfaceTiming | undefined;
    data: Promise<PlanetPixels>;
    cancel(): void;
};
```

## RING_BACKLIGHT

Peak forward-scattered ring glow when the sun is directly behind it.

```ts
const RING_BACKLIGHT = 1.1
```

## RING_CHANCE

Default probability threshold for hosts choosing rings; high-level worlds use explicit bands.

```ts
const RING_CHANCE = 0.45
```

## RING_INNER_SCALE

Default single-ring inner radius as a multiple of planet radius.

```ts
const RING_INNER_SCALE = 1.32
```

## RING_OUTER_SCALE

Default single-ring outer radius as a multiple of planet radius.

```ts
const RING_OUTER_SCALE = 2.05
```

## ringLayout

Each band's seeded gaps (centre and width as fractions across the band,
depth as lost opacity) and ringlet tint, drawn from the ring stream in the
order the ring texture uses them. Plain numbers.

```ts
function ringLayout(bands: readonly RingBandSpec[], random: () => number): {
    band: Readonly<{
        inner: number;
        outer: number;
        opacity: number;
        color: string;
    }>;
    gaps: {
        center: number;
        width: number;
        depth: number;
    }[];
    tint: number;
}[];
```

## scalarPixels

Numeric lattice for cosmetic weather/colour, never height or land/water data.

```ts
function scalarPixels(): Uint8Array<ArrayBuffer>;
```

## seededRandom

The small seeded stream rings and moons draw from.

```ts
function seededRandom(seed: number): () => number;
```

## SOLID_RIDGE_FILTER

Cosmetic albedo only. Resolved ridges retain their original lattice values.
The unresolved mean is measured from the shared seeded cosmetic lattice.

```ts
const SOLID_RIDGE_FILTER: Readonly<{
    start: 0.65;
    end: 1.3;
    mean: 0.669;
}>
```

## solidRidgeShading

GLSL source for cosmetic solid ridge lighting.

```ts
const solidRidgeShading: string
```

## styleFor

A kind style applied to a body: a style without its own look follows the body's climate.

```ts
function styleFor(body: PlanetBody, style: KindStyle): PlanetStyle;
```

## surfaceDetail

GLSL source for cosmetic terrain detail, independent of canonical land/water classification.

```ts
const surfaceDetail: string
```

## SurfaceRequest

A world's surface; solid worlds also get the scattering tables of the air they are dressed in.

```ts
type SurfaceRequest = {
    kind: 'surface';
    body: PlanetBody;
    air?: PlanetAir;
};
```

## surfaceSampling

Shared by the ground, developed patches and clouds. Sampling is part of world identity.

```ts
const surfaceSampling: string
```

## SurfaceTiming

Per-phase worker timing, sent with every surface reply for preparation benches.

```ts
type SurfaceTiming = {
    cacheRead: number;
    generate: number;
    cacheWrite: number;
    cached: boolean;
    helpers: number;
    land?: LandTiming;
};
```

## ValleyRequest

Message payload for a tuning worker rebuilding land maps. See the explicit worker example.

```ts
type ValleyRequest = {
    field: Uint8Array<ArrayBuffer>;
    biomes: Uint8Array<ArrayBuffer>;
    width: number;
    height: number;
    sea: number;
    seed: number;
    valleyStrength: number;
};
```

## VICINITY_SHADOW_GLSL

GLSL declarations and functions that read companion-shadow uniforms.

```ts
const VICINITY_SHADOW_GLSL: string
```

## VicinityShadows

The uniforms returned by `createVicinityShadows`.

```ts
type VicinityShadows = ReturnType<typeof createVicinityShadows>;
```

## weatherFineDetail

Fine billows inside existing cloud only: they shape its interior and tops
but never create cloud in clear sky. Both octaves fade before they become
smaller than a pixel.

```ts
const weatherFineDetail: string
```

## worldKind

Find authoring kind metadata by string ID; unknown IDs return undefined.

```ts
function worldKind(id: string): WorldKind | undefined;
```

## writeSurfaceCache

Attempt a bounded cache write of canonical pixels. Cache availability never determines generation correctness.

```ts
function writeSurfaceCache(data: PlanetPixels): Promise<void>;
```
