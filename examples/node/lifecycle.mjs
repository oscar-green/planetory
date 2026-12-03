import { createPlanetDefinition, serializePlanetDefinition, decodePlanetDefinition, generateSurfaceField } from 'planetory/generator'

export function lifecycle() {
  const body = createPlanetDefinition({ id: 'example', seed: 42, family: 'continental' })
  const edited = createPlanetDefinition({ id: body.id, seed: 43, family: 'continental' })
  const field = generateSurfaceField(edited)
  const saved = serializePlanetDefinition(edited)
  const loaded = decodePlanetDefinition(saved)
  return { body, edited, field, saved, loaded }
}
