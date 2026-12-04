# planetory/worker API

For bundlers that cannot emit the worker themselves. See [Bundlers and workers](workers.md).

Generated from the type declarations. Every export is listed alphabetically.

<!-- public-exports -->

## installPlanetSurfaceWorker

Install the surface-worker message protocol in the current worker. Supply a factory for nested helpers when bundling workers yourself.

```ts
function installPlanetSurfaceWorker(helperFactory?: () => Worker): void;
```
