# Put a planet in your project

Planetory draws a procedural planet with air, weather, moons and rings on your three.js renderer. You pick a kind and a seed. You own the camera and the clock.

![A generated Planetory world](images/planet.png)

## Install

```sh
npm install planetory three
```

Works with three.js 0.155 and newer.

## First planet

`index.html`:

<!-- example: examples/smallest/standalone.html -->
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My planet</title>
    <style>
      html,body{margin:0;background:#121213}canvas{display:block}
    </style>
  </head>
  <body>
    <script type="module" src="./main.js"></script>
  </body>
</html>
```

`main.js`:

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

Run `npx vite` and open the address it prints. Vite needs no configuration. [Try it live](../examples/smallest/index.html?mute=1).

## No bundler

Planetory is plain ESM. Map the two bare names and serve the folder with any static HTTP server:

<!-- example: examples/smallest/importmap.html#L10-L17 -->
```html
<script type="importmap">
  {
    "imports": {
      "three": "./node_modules/three/build/three.module.js",
      "planetory": "./node_modules/planetory/dist/index.js"
    }
  }
</script>
```

## Rules

- Await `system.ready` before the first draw. Generation runs in workers.
- Call `system.update(camera, seconds)` before every draw.
- The planet has radius `system.radius` and starts at the origin. Move it with `system.scene.position`. Do not scale it.
- Serve over HTTP. Workers do not load from `file:`.
- Call `system.dispose()` when you are done with it.

## Next

- [Your scene](scene.md): draw the planet with your own objects.
- [Worlds](customize.md): kinds, seeds, climate, colours, moons and rings.
- [Live changes](editing.md): change a planet while it runs.
- [Save and load](saving.md): JSON and URLs.
- [Quality](quality.md): low, medium or high.
- [Blueprints](blueprint.md): height, plates and climate as data.
- [Generate in Node](generator.md): terrain without drawing.
- [Bundlers and workers](workers.md): esbuild and other bundlers.
- [Troubleshooting](troubleshooting.md)
- [Examples](examples.md)

Reference: [planetory](api-planetory.md), [planetory/generator](api-generator.md), [planetory/worker](api-worker.md).
