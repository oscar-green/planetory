# Bundle the package and its workers

Planetory ships ESM with relative module-worker URLs. Serve it over HTTP(S), not `file:`. Your build must preserve or emit the main surface worker, its nested helpers and the tuning worker.

## Vite

Use this configuration in your project. Excluding Planetory from dependency prebundling keeps relative worker URLs attached to their modules in development. Deduplicating three.js keeps the host and package on the same instance.

<!-- example: examples/vite.config.js -->
```js
import { defineConfig } from 'vite'
export default defineConfig({
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
})
```

The repository's production lab build includes its HTML pages and examples as inputs. Run `npm run build:site`; `site/` is the static output. Serve that directory with an HTTP server. The examples, guide and worker assets are all included. The site currently assumes hosting at the domain root.

## Plain esbuild

This path uses explicit worker factories. It does not use Vite's worker transform. [Open the worker example](../examples/workers/index.html?mute=1) on the Vite site, or build the independent output with `npm run examples:esbuild` and serve `.artifacts/esbuild/` over HTTP. The browser proof tests both outputs.

For your own esbuild project, install esbuild as a development tool and copy the worker example, its shared host and stylesheet with the same relative structure. Bundle all three entries together with this build script; `main.js`, `surface.js` and `tuning.js` must be siblings:

<!-- example: examples/workers/build.mjs -->
```js
import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
const outdir = '.artifacts/esbuild'
await mkdir(outdir, { recursive: true })
await build({
  entryPoints: ['examples/workers/main.js', 'examples/workers/surface.js', 'examples/workers/tuning.js'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outdir,
  minify: false,
})
const html = (await readFile('examples/workers/index.html', 'utf8'))
  .replace('../example.css', './example.css')
  .replace(/<a href="\/docs\/[^"]*">[^<]*<\/a>/g, '')
await writeFile(`${outdir}/index.html`, html)
await writeFile(`${outdir}/example.css`, (await readFile('examples/example.css', 'utf8')).replace('../theme/', './theme/'))

await mkdir(`${outdir}/theme`, { recursive: true })
await copyFile('theme/tokens.css', `${outdir}/theme/tokens.css`)
```

Configure before constructing the system:

<!-- example: examples/workers/main.js -->
```js
import { configurePlanetory, newWorld } from 'planetory'
import { show } from '../host.js'
// esbuild leaves these URLs intact. build.mjs emits each worker beside main.js.
configurePlanetory({
  // Exercise the optional tuning worker too; canonical geography is unchanged.
  developmentOption: name => ({ lookTuning: '1', 'p.valleys': '1.1' })[name],
  surfaceWorker: () => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }),
  tuningWorker: () => new Worker(new URL('./tuning.js', import.meta.url), { type: 'module' }),
})
await show(newWorld('continents', 7))
```

The surface worker installs the package protocol and explicitly creates its nested helpers:

<!-- example: examples/workers/surface.js -->
```js
import { installPlanetSurfaceWorker } from 'planetory/parts'
// The same bundle serves the main surface worker and its nested helpers.
installPlanetSurfaceWorker(() => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }))
```

The tuning worker implements the exported `ValleyRequest` protocol:

<!-- example: examples/workers/tuning.js -->
```js
import { buildLandMaps } from 'planetory/parts'
self.onmessage = ({ data: r }) => {
  try {
    self.postMessage({ land: buildLandMaps(r.field, r.biomes, r.width, r.height, r.sea, r.seed, r.valleyStrength) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
```

## Ownership

Factories must create a new worker when called; do not return a singleton you also use elsewhere. The loader owns reuse and cancellation. `configurePlanetory` replaces realm-wide adapters. Independent configurations need independent realms. `requestFrame` adapters return a cancellation function. `diagnostics` receives named measurements, while `developmentOption` supplies optional tuning values; neither is needed for normal rendering.
