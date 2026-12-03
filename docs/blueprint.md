# Draw your own layers

`createBlueprint(world)` returns typed arrays and numbers for maps or diagrams. It does not create render objects. The [example](../examples/blueprint/index.html?mute=1) draws a height map next to the rendered planet.

## Generate in a worker

Solid blueprints are synchronous and CPU intensive. This worker transfers buffers instead of copying them:

<!-- example: examples/blueprint/worker.js -->
```js
import { createBlueprint, blueprintBuffers } from 'planetory'
self.onmessage = event => {
  const blueprint = createBlueprint(event.data)
  self.postMessage(blueprint, { transfer: blueprintBuffers(blueprint) })
}
```

The sending worker loses access to transferred buffers. `reuse` can share buffers with a previous blueprint; do not transfer buffers that another drawing still owns.

## Draw the data

<!-- example: examples/blueprint/main.js -->
```js
import { newWorld, sampleClimate } from 'planetory'
import { show } from '../host.js'
const world = newWorld('continents', 7)
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
worker.onmessage = ({ data: blueprint }) => {
  const { width, height, data } = blueprint.height
  const canvas = document.querySelector('#map')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const pixels = context.createImageData(width, height)
  // Blueprint row zero is south; canvas row zero is north.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = data[(height - 1 - y) * width + x]
      const i = (y * width + x) * 4
      pixels.data.set(v > blueprint.seaLevel ? [v * 200, v * 240, v * 140, 255] : [20, 60, 100, 255], i)
    }
  context.putImageData(pixels, 0, 0)
  canvas.dataset.ready = 'true'
  canvas.title = JSON.stringify(sampleClimate(blueprint, [1, 0, 0]))
  worker.terminate()
}
worker.postMessage(world)
addEventListener('pagehide', () => worker.terminate(), { once: true })
await show(world)
```

## Coordinates and limits

Directions are unit vectors in the planet frame, with north on +y. Longitude is `atan2(z,x)` and latitude is `asin(y)`, in radians. Grid values lie at texel centres. Row zero is south; reverse rows for a conventional north-up canvas. `sampleGrid` wraps longitude and samples by direction. `traceContours` gives polylines whose points are longitude/latitude pairs; `starts` separates lines and `tags` identifies them.

Solid blueprints include height, coasts, plates, climate, drainage and approximate wind. Gas blueprints have brightness, jets, storms and approximate wind. Check `blueprint.body` first. Plate outlines use a coarse grid. Wind approximates GPU motion; no simulated GPU cloud-shape image is included. Companions and weather represent clock zero.

`createBlueprintPreview` gives solid plates and climate plus coarse elevation, omitting coasts, drainage and weather. Gas previews are full gas blueprints. `createBlueprint(world, { reuse })` reuses arrays only when body and storminess match. Timing metadata varies; deterministic layer values do not imply identical timing records.
