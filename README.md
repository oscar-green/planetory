# Planetory

Procedural planets and stars for three.js. Customize terrain, oceans, air, weather, moons and rings.

**[Builder](https://planetory.ogre.se/lab/planet-viewer.html) · [Lab](https://planetory.ogre.se/lab/planet-viewer.html?kind=continents&seed=7) · [Docs](https://planetory.ogre.se/docs/) · [Examples](https://planetory.ogre.se/docs/examples) · [npm](https://www.npmjs.com/package/planetory)**

![A generated planet turning: clouds and continents in daylight, city lights coming on at dusk](https://raw.githubusercontent.com/oscar-green/planetory/main/lab/landing/loop.webp)

<p align="center">
  <img src="https://raw.githubusercontent.com/oscar-green/planetory/main/lab/landing/islands.webp" width="24%" alt="A blue planet scattered with green islands" />
  <img src="https://raw.githubusercontent.com/oscar-green/planetory/main/lab/landing/desert.webp" width="24%" alt="An orange desert planet with dark basins and glowing lava" />
  <img src="https://raw.githubusercontent.com/oscar-green/planetory/main/lab/landing/alien.webp" width="24%" alt="A planet with violet vegetation under a purple sky" />
  <img src="https://raw.githubusercontent.com/oscar-green/planetory/main/lab/landing/rings.webp" width="24%" alt="A tan banded gas giant with a wide ring" />
</p>

- **A whole world from a seed.** Tectonic plates, terrain, climate, biomes, rivers and seas, generated in workers.
- **Air and weather.** Atmospheric scattering, clouds that drift and change, storms, lightning and city lights. On solid worlds, set `aurora` from 0 to 1 for polar lights. Adjust `auroraSpread`, `auroraWidth` and `auroraMotion` or tint the curtains with `colors.aurora` and `colors.auroraTop`.
- **Giants, moons and rings.** Gas giants with folded bands and storms. Moons and rings cast shadows.
- **Stars.** Pick a solar, red, white or blue star, then adjust its colour, brightness, glow and rays.
- **Lives in your scene.** Your renderer, camera, depth buffer and post-processing keep working.
- **Change it while it runs.** Colours, light, air, clouds, moons and rings change in place.
- **The planet as data.** Read height, plates and climate, or generate terrain in Node without drawing.

## Install

```sh
npm install planetory three
```

- ESM with TypeScript declarations. The types require TypeScript 5.7 or newer.
- three.js 0.155 or newer, with `WebGLRenderer` on WebGL2.
- Vite needs no configuration. For other bundlers, see [bundlers and workers](https://planetory.ogre.se/docs/workers).

To try it without installing, [open the starter in StackBlitz](https://stackblitz.com/github/oscar-green/planetory/tree/main/starter?file=main.js). To start a project from it:

```sh
npx degit oscar-green/planetory/starter my-planet
```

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

Using React Three Fiber? The [scene guide](https://planetory.ogre.se/docs/scene#react-three-fiber) has a component.

## Rules

- Await `system.ready` before the first draw. Generation runs in workers.
- Call `system.update(camera, seconds)` before every draw.
- The planet has radius `system.radius`. Any camera works, perspective or orthographic, from any distance outside the air.
- The system has its own sun. It adds no lights to your scene, and your lights do not reach it. Pass `{ sun: vector }` to light it from your own star.
- `system.render(camera)` draws the system alone, with stars and bloom, and clears the canvas. To mix in your own objects, render your scene instead.
- Any renderer settings work: tone mapping, a logarithmic depth buffer and post-processing chains. World colours are sRGB hex.
- Serve over HTTP. Workers do not load from `file:`.
- Call `system.dispose()` when you no longer need the system.

## Worlds

A world is a small JSON object: a kind, a seed and optional overrides. The same description always gives the same world.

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

Kinds: `continents`, `monsoon`, `steppe`, `islands`, `alien`, `desert`, `ice`, `dark`, `giant`, `ice-giant`, `hot-giant`, `star`.

For a self-luminous star, try `{ kind: 'star', seed: 7, style: 'blue' }`. Use `colors.star` for a custom colour. The surface and corona emit light without adding a three.js light to your scene.

`NUMBER_FIELDS` and `COLOR_FIELDS` list every override with its range. The [worlds guide](https://planetory.ogre.se/docs/customize) has the same tables. Invalid input throws `WorldError`, naming the field.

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

Every export has a doc comment in the type declarations. The [reference](https://planetory.ogre.se/docs/api-planetory) lists them all.

### `createPlanetSystem(renderer, world, options?)`

Returns a `PlanetSystem`:

- `ready`: a promise. It resolves once textures are uploaded, weather is prepared and shaders are compiled. It rejects if you dispose first.
- `update(camera, seconds)`, `render(camera, target?)`, `dispose()`.
- `canApply(world)`, `apply(world)`: change it without a rebuild.
- `scene`, `planet`, `moons`, `ring`: the three.js objects.
- `radius`: the planet's radius before your scale.
- `resolved`: the world with every default filled in.

Options, each with a default:

- `quality`: `'low'`, `'medium'` (default), `'high'` or `'max'`. Max draws at full resolution every frame with volumetric clouds and finer surface lighting. Expect higher GPU and memory use.
- `sun`: a vector toward your own star, in world space. Keep it and change it; the system reads it on every update.
- `sky`: `false` leaves the stars out of `render`.
- `initialTime`: the clock time in seconds of the first frame you will show (default 0). `ready` prepares weather for it.
- `body`: saved geography, pinned under the world's look.
- `orientation`: a quaternion you own, read on every update in place of the world's axis and spin.
- `companionPlane`: a normal you own for the plane of the ring and the moon orbits.
- `shadows`: `false` turns off ring and moon shadows. Moons and rings then use stock materials under your lights.

The [scene guide](https://planetory.ogre.se/docs/scene) covers each option, and how to warm your own render targets.

### Worlds

- `parseWorld(value)`: validate a world. `newWorld(kind, seed, style?)`, `changeKind(world, kind)`: make one.
- `worldToJson`, `worldFromJson`, `worldToParams`, `worldFromParams`: save and load. `WorldError`: what they throw.
- `WORLD_KINDS`, `NUMBER_FIELDS`, `COLOR_FIELDS`, `RING_LIMITS`, `appliesTo(field, kind)`: data for menus and sliders.
- `resolveWorld(worldOrBody, savedBody?)`: every default, the generator body and the drawing style.

### Data

- `createBlueprint(world)`, `createBlueprintPreview(world)`: height, plates, climate and rivers as typed arrays, for maps and gameplay.
- `sampleGrid`, `sampleClimate`, `traceContours`: read a blueprint.
- `riverNetwork(blueprint.drainage.rivers)` traces downstream paths, groups rivers by outlet and counts headwaters on solid worlds.

### Loading and setup

- `preloadPlanet(worldOrBody, { body? })`: start generation before you have a renderer. Returns `{ ready, cancel }`. Create the system, then call `cancel()` to release the preload.
- `configurePlanetory({ surfaceWorker?, requestFrame? })`: supply your own worker factory, or schedule preparation steps on your own frames.
- `CELESTIAL_EMITTER_LAYER`: the layer of the glow sources, for your own selective bloom pass.

### Other entry points

- `planetory/generator`: the terrain generator alone. No DOM, no three.js. Runs in Node and workers.
- `planetory/worker`: `installPlanetSurfaceWorker`, for bundlers that cannot emit the worker themselves.

## Docs

[Get started](https://planetory.ogre.se/docs/) · [Your scene](https://planetory.ogre.se/docs/scene) · [Worlds](https://planetory.ogre.se/docs/customize) · [Live changes](https://planetory.ogre.se/docs/editing) · [Save and load](https://planetory.ogre.se/docs/saving) · [Quality](https://planetory.ogre.se/docs/quality) · [Blueprints](https://planetory.ogre.se/docs/blueprint) · [Node](https://planetory.ogre.se/docs/generator) · [Bundlers](https://planetory.ogre.se/docs/workers) · [Troubleshooting](https://planetory.ogre.se/docs/troubleshooting) · [API](https://planetory.ogre.se/docs/api-planetory)

## Versions

Planetory is in 0.x. Until 1.0, any release can change the API or how a world looks. The [changelog](https://github.com/oscar-green/planetory/blob/main/CHANGELOG.md) says what changed in each one.

- Pin an exact version if your planets must not change.
- To keep exact geography across versions, save `resolveWorld(world).body`. See [save and load](https://planetory.ogre.se/docs/saving).

## Feedback

Built something with Planetory? We'd love to see it. Send a link or a screenshot to [contact@ogre.se](mailto:contact@ogre.se).

- Bugs and ideas: [GitHub Issues](https://github.com/oscar-green/planetory/issues). In the lab, **Report a problem** fills in the world, your browser and your graphics card.
- Questions and everything else: [contact@ogre.se](mailto:contact@ogre.se).

## Contributing

See [CONTRIBUTING.md](https://github.com/oscar-green/planetory/blob/main/CONTRIBUTING.md).

## License and credit

Planetory is made by [OGRE Software](https://www.ogre.se). It is free and open source under the [MIT License](https://github.com/oscar-green/planetory/blob/main/LICENSE), also for commercial projects.

- **What you make is yours.** Pictures, videos, terrain data and saved worlds made with Planetory need no credit and no license notice.
- **Shipping the code.** When you distribute Planetory itself, for example bundled into a game or a site, keep its copyright and license notice with it.
- **Credit is optional and appreciated.** It does not replace the license notice.

```md
Planets made with [Planetory](https://planetory.ogre.se/) by OGRE Software.
```

More in [license and credit](https://planetory.ogre.se/docs/license).
