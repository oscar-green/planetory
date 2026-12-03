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
