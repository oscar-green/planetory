# Generate without drawing

Import `planetory/generator` in Node for tools, servers and tests. It has no DOM or three.js runtime imports. The package installation still declares three.js as a peer; this entry does not instantiate a renderer.

Run `node examples/node/run.mjs` in this repository. In your project, save the two files below together and run `node run.mjs`.

<!-- example: examples/node/generate.mjs -->
```js
import { createPlanetBody, generateSurfaceField, sampleField } from 'planetory/generator'

export function generate(seed = 42) {
  const body = createPlanetBody({ id: 'example', seed, family: 'continental' })
  const field = generateSurfaceField(body)
  return { body, field, height: sampleField(field, [1, 0, 0]) }
}
```

<!-- example: examples/node/run.mjs -->
```js
import { generate } from './generate.mjs'
const { body, field, height } = generate()
console.log(JSON.stringify({ body, width: field.width, height: field.height, equatorHeight: height }, null, 2))
```

## Definitions and fields

`createPlanetBody` takes a low-level solid family or gas palette, not the high-level authoring kind. This example selects the `continental` family. Use `isGasBody` before solid-only functions. `generateSurfaceField` blocks until a complete packed solid field exists. `buildSurfaceField` is a generator that yields between batches if you need cooperative scheduling; Node worker threads can isolate CPU work.

`sampleField(field, direction)` returns reconstructed height at a unit vector in the planet's frame. North is +y. RGBA field channels hold height, moisture, ridge and cloud; biome data is separate. `samplePlanet` evaluates unrounded data, so it need not exactly equal byte-rounded field reconstruction.

Save the complete resolved body, including version tags, rather than a family name. Use `parsePlanetBody` on data you load. Regions come from versioned topology; renderer quality does not decide their identity. Gas bodies use `createGasWeatherBuilder` and `createGasSampler` instead of solid terrain.

The Node example is executed by a unit test that checks dimensions, finite samples, repeatability and seed sensitivity. The [blueprint page](blueprint.md) shows a browser drawing of generated layers.
