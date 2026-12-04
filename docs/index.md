# Put a planet in your project

Planetory draws a procedural planet with air, weather, moons and rings on your three.js renderer.

![A generated Planetory world](images/planet.webp)

## Install

```sh
npm install planetory three
```

Works with three.js 0.155 and newer. Vite needs no configuration.

## First planet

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

[Try it live](../examples/smallest/index.html?mute=1).

## No bundler

Planetory is plain ESM. Skip the install and load both packages from a CDN with an import map:

<!-- example: examples/smallest/importmap.html#L10-L17 -->
```html
<script type="importmap">
  {
    "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js",
      "planetory": "https://cdn.jsdelivr.net/npm/planetory@0.1.4/dist/index.js"
    }
  }
</script>
```

## Rules

- Await `system.ready` before the first draw. Generation runs in workers.
- Call `system.update(camera, seconds)` before every draw.
- The planet has radius `system.radius` and sits at the origin of `system.scene`. Move, turn and scale that like any object.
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
