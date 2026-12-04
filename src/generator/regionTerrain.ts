import type { PlanetDefinition } from './definition.js'
import { samplePlanetPoints, type BiomeWeights } from './geography.js'
import { blend, type Topology } from './topology.js'

/** A land biome name or ocean for a region summary. */
export type RegionBiome = keyof BiomeWeights | 'ocean'
/** Coarse sampled land share and dominant biome of a region. */
export type RegionTerrain = Readonly<{ landShare: number; biome: RegionBiome }>

/**
 * The public terrain of one region, from its centre and two rings of points
 * towards its corners: the share of those points above the saved sea level and
 * the strongest biome on its land. A coarse summary for survey and display, not
 * a placement check against the canonical field.
 */
export function regionTerrain(definition: PlanetDefinition, topology: Topology, regionId: number): RegionTerrain {
  const cell = topology.cells[regionId]
  if (!cell || topology.frequency !== definition.topology.frequency || topology.style !== definition.topology.style)
    throw new Error('Unknown surface region')
  const points = [
    cell.center,
    ...cell.corners.flatMap(corner => [
      blend(cell.center, topology.corners[corner], 0.5),
      blend(cell.center, topology.corners[corner], 0.9),
    ]),
  ]
  const totals: Record<keyof BiomeWeights, number> = { desert: 0, grass: 0, forest: 0, jungle: 0, tundra: 0, rock: 0, snow: 0 }
  let land = 0
  for (const sample of samplePlanetPoints(definition, points)) {
    if (sample.elevation <= definition.terrain.sea) continue
    land++
    for (const name of Object.keys(totals) as (keyof BiomeWeights)[]) totals[name] += sample.weights[name]
  }
  const biome = land
    ? (Object.keys(totals) as (keyof BiomeWeights)[]).reduce((best, name) => (totals[name] > totals[best] ? name : best))
    : 'ocean'
  return { landShare: Math.round((land / points.length) * 100) / 100, biome }
}
