/**
 * The terrain generator alone: no DOM and no three.js, for Node, servers and
 * workers. Bodies are plain versioned JSON.
 */

// Bodies.
export { createPlanetBody, isGasBody, isStarBody, parsePlanetBody, type PlanetBody, type StarBody } from './body.js'
export type { PlanetDefinition } from './definition.js'
export type { GasGiantDefinition } from './gasDefinition.js'
export { PLANET_FAMILIES, type PlanetFamily } from '../config/planetClimates.js'
export { GAS_PALETTES, type GasPalette } from '../config/gasGiants.js'

// Solid worlds.
export { buildSurfaceField, generateSurfaceField } from './surfaceField.js'
export { sampleField, samplePlanet, samplePlanetPoints, type Field, type SurfaceSample } from './geography.js'
export type { Direction } from './topology.js'

// Gas worlds.
export { createGasSampler, generateGasMap, type GasMap } from './gasAppearance.js'
export { createGasWeatherBuilder, type GasWeatherMap } from './gasWeather.js'
