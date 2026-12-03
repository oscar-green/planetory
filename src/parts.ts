/** Advanced composition entry. Hosts own scene order and preparation. */
export {
  EMPTY_RING_TEXTURE,
  MOON_CHANCE,
  MOON_SECOND_CHANCE,
  PLANET_MOON_SALT,
  PLANET_RING_SALT,
  RING_BACKLIGHT,
  RING_CHANCE,
  RING_INNER_SCALE,
  RING_OUTER_SCALE,
  VICINITY_SHADOW_GLSL,
  createMoon,
  createRing,
  createVicinityShadows,
  seededRandom,
  type Moon,
  type VicinityShadows,
} from './companions.js'
export { CHEAP_STEP_BUDGET_MS, createFramePreparation } from './framePreparation.js'
export { createCelestialGlow } from './glow.js'
export { defaultPlanetStyle, kindStyle, styleFor, type KindId, worldKind } from './kinds.js'
export { CELESTIAL_EMITTER_LAYER } from './layers.js'
export { generateMoonPixels, type MoonTextureRecipe } from './moonTextureData.js'
export { addPreparationLights, compileForTarget, drawPreparedScene } from './shaderPreparation.js'
export { readSurfaceCache, writeSurfaceCache } from './surface/cache.js'
export { weatherFineDetail } from './surface/cloudLook.js'
export { generatePlanetPixels, type PlanetPixels } from './surface/data.js'
export { gasAppearanceSampling, gasAppearanceUniforms } from './surface/gasAppearance.js'
export { createGasSim } from './surface/gasSim.js'
export { requestMoonPixels, requestPlanetPixels, requestPlanetPixelsTimed } from './surface/loader.js'
export { forgeCraters } from './surface/procedural/craters.js'
export { forgeNoise } from './surface/procedural/noise.js'
export { surfaceDetail, surfaceSampling } from './surface/sampling.js'
export { SOLID_RIDGE_FILTER, solidRidgeShading } from './surface/shaders.js'
export { type PlanetStyle } from './surface/style.js'
export { createSurfaceView } from './surface/view.js'
export { createWeatherSim } from './surface/weatherSim.js'
export { installPlanetSurfaceWorker, type SurfaceRequest, type SurfaceTiming } from './surface/workerRuntime.js'
export { buildLandMaps } from './surface/landMaps.js'
export type { ValleyRequest } from './tuning.js'

export { moonLayout, ringLayout } from './companions.js'
export { scalarPixels } from './surface/detailNoise.js'
