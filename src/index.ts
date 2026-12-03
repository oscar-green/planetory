/**
 * Planetory: procedural planets with air, clouds, moons and rings for
 * three.js, built from a world description. This file is the module's only
 * entry; viewers import nothing else from it.
 */
export { createPlanetSystem, PLANET_RADIUS, type PlanetSystem, type PlanetSystemOptions } from './system.js'
export {
  appliesTo,
  changeKind,
  COLOR_FIELDS,
  kindBody,
  MAX_RING_BANDS,
  newWorld,
  NUMBER_FIELDS,
  parseWorld,
  RING_LIMITS,
  WORLD_FORMAT,
  WORLD_VERSION,
  WorldError,
  worldFromJson,
  worldFromParams,
  worldToJson,
  worldToParams,
  type ColorField,
  type ColorKey,
  type NumberField,
  type NumberKey,
  type RingBand,
  type WorldDescription,
} from './world.js'
export { WORLD_KINDS, worldKind, type KindId, type KindStyle, type WorldKind } from './kinds.js'
export { DAY_SECONDS, hexFromLinear, linearFromHex, resolveWorld, type ResolvedWorld } from './resolve.js'
export { PLANET_FEATURES } from './features.js'
export {
  BIOMES,
  BLUEPRINT_FORMAT,
  BLUEPRINT_VERSION,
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
  type BlueprintPreview,
  type BlueprintMoon,
  type BlueprintRing,
  type BlueprintStorm,
  type BoundaryKind,
  type GasBlueprint,
  type Polylines,
  type SolidBlueprint,
  type SolidPreview,
} from './blueprint.js'
export { LOOK_PARAMETERS, type LookParameter } from './surface/lookTuning.js'
export type { PlanetFeature } from './surface/features.js'
export type { SurfaceQuality } from './surface/view.js'
export type { PlanetGrade } from './surface/planetGrade.js'

export { configurePlanetory, type PlanetoryOptions } from './runtime.js'
