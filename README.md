# Planetory

Procedural planets, atmosphere, weather, moons and rings for three.js. MIT, ESM,
with TypeScript declarations. The generator also runs in plain Node.

## Install and draw

Install a packed release with `npm install ./planetory-0.1.3.tgz three`.
The host supplies one shared copy of three.js.

```js
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(800, 600)
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const camera = new THREE.PerspectiveCamera(45, 800 / 600, 1, 4000)
const world = { ...newWorld('islands', 42), moons: 2 }
const system = createPlanetSystem(renderer, world, { quality: 'high' })
camera.position.set(0, 0, system.radius * 3.5)
camera.lookAt(0, 0, 0)
await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})
// On teardown: renderer.setAnimationLoop(null)
// Then system.dispose() and renderer.dispose()
```

A [world description](docs/world-format.md) is a small JSON object with a kind,
seed and optional overrides. `parseWorld` validates objects; `worldFromJson`
validates text. `resolveWorld` produces the canonical body and presentation style.
`system.apply(world)` changes live properties when `system.canApply(world)` is true;
otherwise prepare a replacement system and retain the current picture until ready.

## Entries

- `planetory`: world format, validation, kinds, resolution, features, look parameters,
  host configuration, `createPlanetSystem`, `createBlueprint` and `createBlueprintPreview` (plus sampling,
  contour and transferable-buffer helpers).
- `planetory/generator`: bodies, definitions, climates, palettes, seeds, noise,
  topology, sizing, terrain, region sampling, gas weather and habitable-world factory.
  This entry needs neither three.js nor the DOM.
- `planetory/parts`: advanced scene composition. Surface views and loading/cache,
  companions, styles, glow, layers, simulation and preparation helpers. Use this
  when the host owns draw order and readiness. The explicit exports are in
  [src/parts.ts](src/parts.ts); internal paths are not public API.

## Host integration

`configurePlanetory({ developmentOption, requestFrame, surfaceWorker,
tuningWorker, diagnostics })` supplies optional host adapters before construction.
No adapter means default features, ordinary animation frames, standard module
workers and no diagnostics. The package does not read the address bar or any
bundler environment. A viewer can supply a `developmentOption(name)` reader for
`planetOff`, `lookTuning`, `p.<parameter>` and `biomeDetail`.
Configuration is per JavaScript realm; use separate realms for independent tuning.

Workers use `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`.
Vite hosts exclude `planetory` from dependency prebundling and deduplicate `three`.
Other bundlers can supply `surfaceWorker` and `tuningWorker` factories. A custom
surface-worker entry calls `installPlanetSurfaceWorker(helperFactory)` from
`planetory/parts`; the factory creates its nested helpers. A custom tuning worker
handles the exported `ValleyRequest` protocol using `buildLandMaps` from the advanced
entry. See [renderer ownership](docs/renderer.md).

## Work on the package

```
npm ci
npm run build
npm test
npm run lint
npm run test:browser
npm run lab
npm pack
```

Open `/lab/planet-viewer.html?mute=1` on port 5353. The lab uses the built package;
run `npm run build -- --watch` in another terminal while editing. Chrome is used
by the Playwright browser check. There is no hosted CI.

`src/` contains the package, `lab/viewer/` the editor, `tests/` its checks and
`docs/` its contracts. The wizard lives in `lab/viewer/wizard/`.
Only `dist/`, this README and LICENSE ship in the tarball. `dist/` retains one
standard ESM file per source module, declarations and source maps.

## Guided authoring and blueprints

The lab address without a world opens the wizard. Choose a kind and seed, then
walk through the world's layers, inspect **All layers**, and reveal the same world
in the editor. An address with `kind` and `seed` opens the editor directly; its
**New planet** button returns to the wizard. Steps and choices are shareable in
the address. Back and Forward retain the world. Phone layouts and reduced motion
are supported. See [the wizard and blueprint contract](docs/wizard.md).

```js
import { createBlueprint, newWorld, sampleClimate, blueprintBuffers } from 'planetory'

// Run expensive solid-world generation in your own worker.
const blueprint = createBlueprint(newWorld('continents', 7))
if (blueprint.body === 'solid') {
  const climate = sampleClimate(blueprint, [1, 0, 0])
  console.log(climate)
}
// Inside a worker: transfer instead of copying the typed arrays.
postMessage(blueprint, { transfer: blueprintBuffers(blueprint) })
```

Blueprints contain typed arrays and numbers, not render objects. They expose the
same seeded geography and companion layout. Wind is approximate, plate outlines
use a coarser grid, and the drawing is static at clock zero; simulated GPU cloud
shapes are deliberately omitted. The contract explains these limits.

### Zoom seam checks

`npm run test:browser -- --only zoom --gpu --repeat 3` runs the zoom check
in uncapped Metal Chrome; omit `--gpu` for ordinary frame-capped Chrome. Both
modes retain five samples at each wheel speed/direction and explicitly check
both zoom bounds.

Each sample captures the viewer's next actual draw and a fresh whole redraw of
that same scene, camera and clock at the observed reduced-sky density. The lab's
`inspectFrame` export supports this diagnostic without changing normal drawing.
The reference compositor has no history at the sampled density, so it cannot
reuse a stale half. Each motion case must capture a reduced-density zoom frame,
and those frames must redraw both halves. Reference dimensions and whole redraws
are checked too.

The seam ratio is `1 + centreGradientError / referenceMeanColumnJump`, with the
unchanged limit of 2.5. The error compares signed RGB gradients across the centre
column with the whole reference. Matching picture edges contribute zero error;
a tear also counts when it cancels a real edge. The former image-average ratio
is retained as `rawRatio`, alongside the reference ratio, density and differing
channel count. A small planet's genuine cloud edge can exceed 2.5 relative to
mostly black sky, so that raw ratio alone is not evidence of a half-refresh tear.
PNG pairs and measurements are saved under `.artifacts/browser`.
