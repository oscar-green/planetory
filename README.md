# Planetory

Procedural planets for three.js. Customize terrain, oceans, air, weather, moons and rings.

Site and live builder: https://planetory.ogre.se

![A generated planet](docs/images/planet.webp)

## Install

```sh
npm install planetory three
```

ESM with TypeScript declarations. Works with three.js 0.155 and newer. Vite needs no configuration.

## Usage

`renderer` and `camera` are your own three.js renderer and camera.

<!-- example: examples/smallest/main.js#L1-L11 -->
```js
import { createPlanetSystem } from 'planetory'
import { camera, renderer } from './renderer.js'

const system = createPlanetSystem(renderer, { kind: 'islands', seed: 42 })
camera.position.set(0, 0, system.radius * 3.5)

await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})
```

## In your own scene

Add `system.scene` to your scene and render as usual. Your objects and the planet share one depth buffer. Move, turn and scale it like any object.

```js
const system = createPlanetSystem(renderer, world)
scene.add(system.scene)
await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  renderer.render(scene, camera)
})
```

## Rules

- Await `system.ready` before the first draw. Generation runs in workers.
- Call `system.update(camera, seconds)` before every draw.
- The planet has radius `system.radius`. Any camera works, perspective or orthographic, from any distance outside the air.
- The system has its own sun. It adds no lights to your scene, and your lights do not reach it. Pass `{ sun: vector }` to light it from your own star.
- `system.render(camera)` draws the system alone, with stars and bloom, and clears the canvas. To mix in your own objects, render your scene instead.
- Renderer settings are yours: any tone mapping, a logarithmic depth buffer and post-processing chains all work. World colours are sRGB hex.
- Serve over HTTP. Workers do not load from `file:`.
- Call `system.dispose()` when you are done with it.

## Worlds

A world is a small JSON object: a kind, a seed and optional overrides. The same world always gives the same planet.

```js
import { worldFromJson, worldToJson } from 'planetory'

const world = {
  kind: 'giant',
  seed: 19,
  bands: 12,
  moons: 2,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43' },
}
const saved = worldToJson(world)
const loaded = worldFromJson(saved)
```

Kinds: `continents`, `monsoon`, `steppe`, `islands`, `alien`, `desert`, `ice`, `dark`, `giant`, `ice-giant`, `hot-giant`.

`NUMBER_FIELDS` and `COLOR_FIELDS` list every override with its range. The [worlds guide](docs/customize.md) has the same tables. Invalid input throws `WorldError`, naming the field.

To change a planet that is already drawn:

```js
if (system.canApply(next)) system.apply(next)
else {
  const replacement = createPlanetSystem(renderer, next)
  await replacement.ready
  void system.dispose()
  system = replacement
}
```

## API

`planetory`

- `createPlanetSystem(renderer, worldOrBody, { body?, quality?, initialTime?, sky?, sun?, orientation?, companionPlane?, shadows? })` returns a `PlanetSystem`:
  - `ready`: promise, resolves after surface texture uploads, simulation preparation for `initialTime`, and scene compilation and draw-ahead for canvas output. See the [scene guide](docs/scene.md) to warm your own output.
  - `update(camera, seconds)`, `render(camera, target?)`, `dispose()`.
  - `canApply(world)`, `apply(world)`: change it without a rebuild.
  - `scene`, `planet`, `moons`, `ring`: the three.js objects.
  - `radius`: the planet's radius before your scale. `resolved`: the world with every default filled in.
  - `initialTime` is the first visible clock time in seconds (default 0); `ready` prepares weather for it. Keep calling `update` with that clock.
  - `body` pins saved geography under the world’s look; pass a body as the second argument for its plain family/palette look.
  - `orientation` is a mutable quaternion in system space. `companionPlane` is a mutable ring/orbit normal in system space. `shadows: false` disables analytic patches; companion materials then use host lighting. Hidden rings and moons cast no analytic shadows.
  - Options: `quality` is `'low'`, `'medium'` (default) or `'high'`. `sky: false` leaves the stars out of `render`. `sun` is a world-space direction toward your own star.
- `parseWorld(value)`: validate a world. `newWorld(kind, seed, style?)`, `changeKind(world, kind)`: make one.
- `worldToJson`, `worldFromJson`, `worldToParams`, `worldFromParams`: save and load. `WorldError`: what they throw.
- `WORLD_KINDS`, `NUMBER_FIELDS`, `COLOR_FIELDS`, `RING_LIMITS`, `appliesTo(field, kind)`: data for menus and sliders.
- `resolveWorld(worldOrBody, savedBody?)`: every default, the generator body and the drawing style.
- `preloadPlanet(worldOrBody, { body? })`: CPU-only preparation; returns `{ ready, cancel }`. Keep it until system construction to share work, then cancel to release the preload.
- `CELESTIAL_EMITTER_LAYER`: marks objects for your own selective bloom pass; they also keep layer 0.
- `createBlueprint(world)`, `createBlueprintPreview(world)`, `sampleGrid`, `sampleClimate`, `traceContours`: height, plates, climate and rivers as typed arrays, for maps and gameplay.
- `configurePlanetory({ surfaceWorker?, requestFrame? })`: supply your worker or preparation frame scheduler. The scheduler takes a frame callback and returns a cancellation function.

`planetory/generator`: the terrain generator alone. No DOM, no three.js. Runs in Node and workers.

`planetory/worker`: `installPlanetSurfaceWorker`, for bundlers that cannot emit the worker themselves.

Every export has a doc comment in the type declarations.

## Docs

[Get started](docs/index.md) · [Your scene](docs/scene.md) · [Worlds](docs/customize.md) · [Live changes](docs/editing.md) · [Save and load](docs/saving.md) · [Quality](docs/quality.md) · [Blueprints](docs/blueprint.md) · [Node](docs/generator.md) · [Bundlers](docs/workers.md) · [Troubleshooting](docs/troubleshooting.md) · [API](docs/api-planetory.md)

MIT licensed.
