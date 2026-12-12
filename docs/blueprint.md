# Read a planet as data

`createBlueprint(world)` returns typed arrays and numbers: height, coasts, plates, climate, rivers and wind. Use it for maps, diagrams and gameplay. It creates nothing to draw.

The [example](../examples/blueprint/index.html) draws a height map beside the planet.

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

## Reading it

```js
const { width, height, data } = blueprint.height
const isLand = data[row * width + column] > blueprint.seaLevel
const climate = sampleClimate(blueprint, [1, 0, 0])
```

The [example source](../examples/blueprint/main.js) paints these as an image.

## Coordinates

- Directions are unit vectors in the planet's frame. North is +y.
- Longitude is `atan2(z, x)` and latitude is `asin(y)`, in radians.
- Row zero is south. Reverse the rows for a north-up image.
- `sampleGrid(grid, direction)` wraps longitude.
- `traceContours` returns polylines of longitude and latitude pairs. `starts` separates the lines.

## What is in it

- Solid: height, coasts, plates, climate, drainage and approximate wind.
- Gas: brightness, jets, storms and approximate wind.
- Stars expose `color`, `intensity`, `corona` and `rays` alongside the seed, radius and axis. The preview returns the full star blueprint.
- Check `blueprint.body` first. Moons and weather describe clock zero.
- `createBlueprintPreview(world)` is faster: plates, climate and coarse height only.
- `createBlueprint(world, { reuse })` reuses a previous blueprint's arrays when the body matches.
