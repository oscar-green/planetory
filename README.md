# Planetory

Procedural planets for three.js. A kind and a seed give you terrain, oceans, air, weather, moons and rings.

![A generated planet](docs/images/planet.png)

## Install

```sh
npm install planetory three
```

ESM with TypeScript declarations. Works with three.js 0.155 and newer. Vite needs no configuration. Without a bundler, use an [import map](docs/index.md#no-bundler).

## Usage

<!-- example: examples/smallest/main.js#L1-L25 -->
```js
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)

const world = newWorld('islands', 42)
const system = createPlanetSystem(renderer, world, { quality: 'medium' })

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
camera.position.set(0, 0, system.radius * 3.5)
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
```

## In your own scene

Add `system.scene` to your scene and render as usual. Your objects and the planet share one depth buffer.

```js
const system = createPlanetSystem(renderer, world, { quality: 'medium', sky: false })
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
- The planet has radius `system.radius` and starts at the origin. Move it with `system.scene.position`. Do not scale it.
- `system.render(camera)` draws the system alone, with star sky and bloom, and clears the canvas. To mix in your own objects, render your scene instead.
- Set `renderer.toneMapping = THREE.ACESFilmicToneMapping`. World colours are sRGB hex.
- Serve over HTTP. Workers do not load from `file:`.
- Call `system.dispose()` when you are done with it.

## Worlds

A world is a small JSON object: a kind, a seed and optional overrides. The same world always gives the same planet.

```js
import { newWorld, parseWorld, worldFromJson, worldToJson } from 'planetory'

const world = parseWorld({
  ...newWorld('giant', 19),
  bands: 12,
  moons: 2,
  rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }],
  colors: { band1: '#634f43' },
})
const saved = worldToJson(world)
const loaded = worldFromJson(saved)
```

Kinds: `continents`, `monsoon`, `steppe`, `islands`, `alien`, `desert`, `ice`, `dark`, `giant`, `ice-giant`, `hot-giant`.

`NUMBER_FIELDS` and `COLOR_FIELDS` list every override with its range. The [worlds guide](docs/customize.md) has the same tables. Invalid input throws `WorldError`, naming the field.

To change a planet that is already drawn:

```js
if (system.canApplyLive(next)) system.apply(next)
else {
  const replacement = createPlanetSystem(renderer, next, { quality: 'medium' })
  await replacement.ready
  void system.dispose()
  system = replacement
}
```

## API

`planetory`

- `createPlanetSystem(renderer, world, { quality, sky?, liveColours? })` returns a `PlanetSystem`:
  - `ready`: promise, resolves when the planet can be drawn.
  - `update(camera, seconds)`, `render(camera, target?)`, `dispose()`.
  - `canApplyLive(world)`, `apply(world)`: change it without a rebuild.
  - `scene`, `root`, `planet`, `moons`, `ring`: the three.js objects.
  - `radius`: visible radius in scene units. `resolved`: the world with every default filled in.
- `newWorld(kind, seed, style?)`, `parseWorld(value)`, `changeKind(world, kind)`: make and validate worlds.
- `worldToJson`, `worldFromJson`, `worldToParams`, `worldFromParams`: save and load. `WorldError`: what they throw.
- `WORLD_KINDS`, `NUMBER_FIELDS`, `COLOR_FIELDS`, `RING_LIMITS`, `appliesTo(field, kind)`: data for menus and sliders.
- `resolveWorld(world)`: every default, the generator body and the drawing style.
- `createBlueprint(world)`, `createBlueprintPreview(world)`, `sampleGrid`, `sampleClimate`, `traceContours`: height, plates, climate and rivers as typed arrays, for maps and gameplay.
- `configurePlanetory(options)`: supply your own worker when your bundler cannot emit it.

`planetory/generator`: the terrain generator alone. No DOM, no three.js. Runs in Node and workers.

`planetory/worker`: `installPlanetSurfaceWorker`, for bundlers that cannot emit the worker themselves.

Every export has a doc comment in the type declarations.

## Docs

[Get started](docs/index.md) · [Your scene](docs/scene.md) · [Worlds](docs/customize.md) · [Live changes](docs/editing.md) · [Save and load](docs/saving.md) · [Quality](docs/quality.md) · [Blueprints](docs/blueprint.md) · [Node](docs/generator.md) · [Bundlers](docs/workers.md) · [Troubleshooting](docs/troubleshooting.md) · [API](docs/api-planetory.md)

MIT licensed.
