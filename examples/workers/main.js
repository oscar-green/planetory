import { configurePlanetory, newWorld } from 'planetory'
import { show } from '../host.js'

// The bundler leaves this URL alone. build.mjs emits surface.js beside main.js.
configurePlanetory({
  surfaceWorker: () => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }),
})
await show(newWorld('continents', 7))
