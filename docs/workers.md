# Bundlers and workers

Planetory generates terrain, land maps and air scattering tables in module workers. Live air edits use the same worker entry. Planetory creates workers with:

```js
new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
```

- **Vite**: works with no configuration, in development and in production builds. Tested with Vite 8.
- **Other bundlers**: work if they emit workers from that pattern. esbuild does not, so give it a factory.

Always serve over HTTP. Workers do not load from `file:`.

## Worker factory

When your bundler cannot emit the worker, build it as your own entry and hand Planetory a factory.

`surface.js`, your worker entry:

<!-- example: examples/workers/surface.js -->
```js
import { installPlanetSurfaceWorker } from 'planetory/worker'
// The same bundle serves the main surface worker and its nested helpers.
installPlanetSurfaceWorker(() => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }))
```

In your application, before you create a system:

<!-- example: examples/workers/main.js#L5-L7 -->
```js
configurePlanetory({
  surfaceWorker: () => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }),
})
```

Bundle both files as entry points into the same folder. The factory must return a new worker on every call. Planetory owns reuse and cancellation.

The surface worker can split field rows, land maps and air tables among nested helpers. If the helpers are unavailable or report a failure, the surface worker builds the affected data itself.

[Open the example](../examples/workers/index.html?mute=1). Its [esbuild script](../examples/workers/build.mjs) is tested with `npm run examples:esbuild`.


## Preload before creating a renderer

`preloadPlanet` starts the worker field, air tables and land maps without a renderer and without constructing GPU resources. It accepts a world, a body alone, or a world with `{ body }`, just like system construction:

```js
import { preloadPlanet, createPlanetSystem } from 'planetory'

const preload = preloadPlanet(world, { body })
await preload.ready
const system = createPlanetSystem(renderer, world, { body })
preload.cancel() // release the preload; the system now owns its own reference
await system.ready
```

You can create the system while preloading is still pending. Equal validated bodies share both pending and completed buffers. Different air optics prepare only new air tables, reusing the field and land maps. Quality does not affect CPU data. Palette changes change the resolved body, so use the same world and body for preloading and construction.

Keep the preload handle until you construct the system. Call `cancel()` if you abandon it, including after `ready` resolves, to release retained buffers. Cancellation rejects a pending `ready` and stops workers when no other preload or system needs them. It is idempotent and never cancels another owner. Failures reject `ready`; a later call can retry. No unbounded global buffer cache is retained after all owners release their handles. This is separate from the worker's persistent browser cache.

## Use the host's preparation clock

Before constructing systems, configure the scheduler that places preparation steps on your frames:

```js
configurePlanetory({ requestFrame: callback => hostFrames.enqueue(callback) })
// hostFrames.enqueue must return a function that removes this callback.
const system = createPlanetSystem(renderer, world)
```

Each callback must run once, on a future frame, with a timestamp in milliseconds. Planetory yields to a task after that callback so the frame can finish before GPU work starts. Keep driving the host frame loop while awaiting `system.ready`; otherwise preparation cannot finish. The cancellation function removes a pending callback when a system is disposed. Cheap CPU steps can share one slot; uploads, compilation and simulation draws yield between steps. `configurePlanetory({})` restores browser `requestAnimationFrame`. Configuration replaces the previous configuration; include `surfaceWorker` as well if you need both.
