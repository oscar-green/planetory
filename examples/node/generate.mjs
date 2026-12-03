import { createPlanetBody, generateSurfaceField, sampleField } from 'planetory/generator'

export function generate(seed = 42) {
  const body = createPlanetBody({ id: 'example', seed, family: 'continental' })
  const field = generateSurfaceField(body)
  return { body, field, height: sampleField(field, [1, 0, 0]) }
}
