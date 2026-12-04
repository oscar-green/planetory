import { createPlanetDefinition, parsePlanetDefinition, type PlanetDefinition } from './definition.js'
import { sampleField, type Field } from './geography.js'
import { buildSurfaceField } from './surfaceField.js'
import { seedFor } from './noise.js'
import { createSurfaceTopology, tangentFrame, unit, type Direction } from './topology.js'

/** Sampled land fraction and suitable region IDs from bounded habitability checks. */
export type PlanetSuitability = Readonly<{ sampledLandFraction: number; suitableRegions: readonly number[] }>
/** Bounded canonical-data check, not an exhaustive guarantee about every point in a region. */
export function assessHabitablePlanet(definition: PlanetDefinition, field: Field): PlanetSuitability {
  let dry = 0
  const samples = 512
  for (let i = 0; i < samples; i++) {
    const y = 1 - (2 * (i + 0.5)) / samples,
      angle = i * 2.399963229728653,
      radius = Math.sqrt(1 - y * y)
    if (sampleField(field, [radius * Math.cos(angle), y, radius * Math.sin(angle)]) > definition.terrain.sea) dry++
  }
  const grid = createSurfaceTopology(definition.topology.frequency, definition.topology.style)
  const suitableRegions: number[] = []
  for (const cell of grid.cells) {
    const [tangent, bitangent] = tangentFrame(cell.center),
      heights = [sampleField(field, cell.center)]
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8,
        distance = 0.025 / definition.radius
      const n = unit(
        cell.center.map((v, k) => v + distance * (tangent[k] * Math.cos(angle) + bitangent[k] * Math.sin(angle))) as unknown as Direction,
      )
      heights.push(sampleField(field, n))
    }
    if (Math.min(...heights) > definition.terrain.sea + 0.025 && Math.max(...heights) - Math.min(...heights) < 0.2)
      suitableRegions.push(cell.id)
  }
  return { sampledLandFraction: dry / samples, suitableRegions }
}
const suitable = (assessment: PlanetSuitability) =>
  assessment.sampledLandFraction >= 0.2 && assessment.sampledLandFraction <= 0.88 && assessment.suitableRegions.length >= 8
/** Cooperatively build a world with dry, gently sloping regions. */
export function* buildHabitablePlanetDefinition(options: Parameters<typeof createPlanetDefinition>[0]) {
  const initial = createPlanetDefinition(options)
  for (let attempt = 0; attempt <= 4; attempt++) {
    const definition =
      attempt === 0
        ? initial
        : parsePlanetDefinition({
            ...initial,
            terrain:
              attempt < 4
                ? { ...initial.terrain, seed: seedFor(initial.seed, `starter-terrain-v1:${attempt}`) }
                : { seed: 0xd11482a9, scale: 3.1, sea: 0.4, warp: 0.28, contrast: 1.65 },
          })
    const field = yield* buildSurfaceField(definition)
    const suitability = assessHabitablePlanet(definition, field)
    if (suitable(suitability)) return { definition, suitability, attempts: attempt + 1, usedFallback: attempt === 4 }
  }
  throw new Error('Habitable planet fallback failed qualification')
}

/**
 * Run the bounded habitable-world builder synchronously; returns a definition and suitability
 * evidence or throws when qualification fails.
 */
export function createHabitablePlanetDefinition(options: Parameters<typeof createPlanetDefinition>[0]) {
  const builder = buildHabitablePlanetDefinition(options)
  let step = builder.next()
  while (!step.done) step = builder.next()
  return step.value
}
