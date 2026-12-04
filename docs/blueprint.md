# Read a planet as data

`createBlueprint(world)` returns typed arrays and numbers: height, coasts, plates, climate, rivers and wind. Use it for maps, diagrams and gameplay. It creates nothing to draw.

The [example](../examples/blueprint/index.html?mute=1) draws a height map beside the planet.

## In a worker

A solid blueprint is synchronous and slow enough to block a frame. Build it in a worker and transfer the buffers:

<!-- example: examples/blueprint/worker.js -->
```js
import { createBlueprint, blueprintBuffers } from 'planetory'
self.onmessage = event => {
  const blueprint = createBlueprint(event.data)
  self.postMessage(blueprint, { transfer: blueprintBuffers(blueprint) })
}
```

## Drawing it

<!-- example: examples/blueprint/main.js#L3-L24 -->
```js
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
```

## Coordinates

- Directions are unit vectors in the planet's frame. North is +y.
- Longitude is `atan2(z, x)` and latitude is `asin(y)`, in radians.
- Row zero is south. Reverse the rows for a north-up image.
- `sampleGrid(grid, direction)` wraps longitude for you.
- `traceContours` returns polylines of longitude and latitude pairs. `starts` separates the lines.

## What is in it

- Solid: height, coasts, plates, climate, drainage and approximate wind.
- Gas: brightness, jets, storms and approximate wind.
- Check `blueprint.body` first. Moons and weather describe clock zero.
- `createBlueprintPreview(world)` is faster: plates, climate and coarse height only.
- `createBlueprint(world, { reuse })` reuses a previous blueprint's arrays when the body matches.
