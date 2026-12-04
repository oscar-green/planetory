# Bundlers and workers

Planetory generates terrain in module workers. It creates them the standard way:

```js
new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
```

- **Vite**: works with no configuration, in development and in production builds. Tested with Vite 8.
- **No bundler**: works. See the [import map](index.md#no-bundler).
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

[Open the example](../examples/workers/index.html?mute=1). Its [esbuild script](../examples/workers/build.mjs) is tested with `npm run examples:esbuild`.
