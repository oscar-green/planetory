/**
 * For bundlers that cannot emit Planetory's worker themselves. Import this in
 * your own worker entry; it has no DOM and no three.js.
 */
export { installPlanetSurfaceWorker } from './surface/workerRuntime.js'
