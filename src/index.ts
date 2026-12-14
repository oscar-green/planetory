/**
 * Planetory: procedural stars and planets with air, clouds, moons and rings for
 * three.js, built from a world description. Everything a host needs is here;
 * `planetory/generator` is the terrain generator alone and `planetory/worker`
 * is for bundlers that cannot emit the worker themselves.
 */

// Draw a world.
export { createPlanetSystem, type PlanetSystem, type PlanetSystemOptions } from './system.js'
export type { SurfaceQuality } from './surface/view.js'
export { configurePlanetory, type PlanetoryOptions } from './runtime.js'

// Describe, validate, save and load a world.
export {
  changeKind,
  newWorld,
  parseWorld,
  WorldError,
  worldFromJson,
  worldFromParams,
  worldToJson,
  worldToParams,
  type RingBand,
  type WorldDescription,
} from './world.js'
export { DAY_SECONDS, resolveWorld, type ResolvedWorld } from './resolve.js'

// The kinds and fields a world can have, for menus and sliders.
export { isStarBody, type StarBody } from './generator/body.js'
export { WORLD_KINDS, worldKind, type KindId, type WorldKind } from './kinds.js'
export {
  appliesTo,
  COLOR_FIELDS,
  MAX_RING_BANDS,
  NUMBER_FIELDS,
  RING_LIMITS,
  type ColorField,
  type ColorKey,
  type NumberField,
  type NumberKey,
} from './world.js'

// Read a world as data.
export {
  BIOMES,
  blueprintBuffers,
  boundaryKind,
  createBlueprint,
  createBlueprintPreview,
  sampleClimate,
  sampleGrid,
  traceContours,
  type BiomeName,
  type Blueprint,
  type BlueprintGrid,
  type BlueprintMoon,
  type BlueprintPreview,
  type BlueprintRing,
  type BlueprintStorm,
  type BoundaryKind,
  type GasBlueprint,
  type Polylines,
  type StarBlueprint,
  type SolidBlueprint,
  type SolidPreview,
} from './blueprint.js'
export { riverNetwork, type RiverNetwork } from './riverNetwork.js'

// Prepare CPU data and select emitters in a host's bloom pass.
export { preloadPlanet } from './preload.js'
export { CELESTIAL_EMITTER_LAYER } from './layers.js'
