# Generate without drawing

`planetory/generator` is the terrain generator alone. It has no DOM and no three.js imports, so it runs in Node, on servers and in workers.

<!-- example: examples/node/generate.mjs -->
```js
import { createPlanetBody, generateSurfaceField, sampleField } from 'planetory/generator'

export function generate(seed = 42) {
  const body = createPlanetBody({ id: 'example', seed, family: 'continental' })
  const field = generateSurfaceField(body)
  return { body, field, height: sampleField(field, [1, 0, 0]) }
}
```

Run it in this repository with `node examples/node/run.mjs`.

## What you get

- `createPlanetBody` takes a generator family such as `'continental'` or a gas palette. These are lower level than world kinds. To start from a world, use `resolveWorld(world).body` from the main entry.
- `generateSurfaceField(body)` returns the packed field: RGBA bytes for height, moisture, ridge and cloud, plus biome data. It blocks until done. `buildSurfaceField` yields between batches.
- `sampleField(field, direction)` returns height at a unit vector. North is +y.
- `samplePlanet` samples before byte rounding, so it can differ slightly from `sampleField`.
- `samplePlanetPoints(body, directions)` returns the same unrounded samples as `samplePlanet`, in input order. Use it for surveys, routes or preview grids. Pass unit vectors such as `[[1, 0, 0], [0, 1, 0]]`.
- Gas bodies use `createGasSampler` and `createGasWeatherBuilder`. Check with `isGasBody`.

## Saving

A body is plain JSON with version tags. Save the whole body, and pass loaded data through `parsePlanetBody`.

For ready-made map layers, see [blueprints](blueprint.md).
