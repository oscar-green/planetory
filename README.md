# Planetory

Procedural planets, atmosphere, weather, moons and rings for three.js. MIT, ESM,
with TypeScript declarations. The generator also runs in plain Node.

## Install and draw

Install a packed release with `npm install ./planetory-0.1.0.tgz three`.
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
  host configuration and `createPlanetSystem`.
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
`docs/` its contracts. Future guided authoring pages fit beside `lab/viewer/`.
Only `dist/`, this README and LICENSE ship in the tarball. `dist/` retains one
standard ESM file per source module, declarations and source maps.
