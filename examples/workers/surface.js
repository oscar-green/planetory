import { installPlanetSurfaceWorker } from 'planetory/parts'
// The same bundle serves the main surface worker and its nested helpers.
installPlanetSurfaceWorker(() => new Worker(new URL('./surface.js', import.meta.url), { type: 'module' }))
