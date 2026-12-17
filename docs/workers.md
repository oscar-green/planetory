---
description: "How Planetory uses module workers for terrain and air, and how to make them work in Vite, esbuild and other bundlers."
---

# Bundlers and workers

Planetory generates terrain, land maps and air scattering tables in module workers. Live air edits use the same worker entry. Planetory creates workers with:

```js
new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
```

- **Vite**: works with no configuration, in development and in production builds. Tested with Vite 8.
- **Other bundlers**: work if they emit workers from that pattern. esbuild does not, so it needs a factory.

Always serve over HTTP. Workers do not load from `file:`.

## Worker factory

When your bundler cannot emit the worker, build it as your own entry and pass Planetory a factory.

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

[Open the example](../examples/workers/index.html). Its [esbuild script](../examples/workers/build.mjs) is tested with `npm run examples:esbuild`.


## Preload before you have a renderer

`preloadPlanet` starts the workers on terrain, land maps and air tables. It needs no renderer and creates nothing on the GPU. It takes a world, a body, or a world with `{ body }`, like `createPlanetSystem`:

```js
import { preloadPlanet, createPlanetSystem } from 'planetory'

const preload = preloadPlanet(world, { body })
await preload.ready
const system = createPlanetSystem(renderer, world, { body })
preload.cancel() // the system holds the data now
await system.ready
```

- Pass the same world and body to both calls. A different palette is a different body.
- You may create the system while the preload is still pending. They share the work.
- Keep the handle until the system exists, then call `cancel()`. Call it too if you give up, even after `ready` resolved. It frees the buffers.
- `cancel()` rejects a pending `ready`. It stops the workers only when no other preload or system needs them. Calling it twice is safe.
- A failure rejects `ready`. A later call can try again.
- Quality does not change the data. A world that differs only in its air prepares new air tables and reuses the rest.

## Prepare on your own frames

Planetory prepares a planet in steps, one per frame. By default it uses `requestAnimationFrame`. To run the steps on your own frame loop, set a scheduler before you create a system:

```js
configurePlanetory({ requestFrame: callback => hostFrames.enqueue(callback) })
// hostFrames.enqueue must return a function that removes this callback.
const system = createPlanetSystem(renderer, world)
```

- Run each callback once, on a later frame, with a timestamp in milliseconds.
- Keep your frame loop running while you await `system.ready`. Preparation cannot finish without it.
- The returned function removes a pending callback. Planetory calls it on dispose.
- `configurePlanetory` replaces the whole configuration. Pass `surfaceWorker` again if you need both. `configurePlanetory({})` restores the defaults.
