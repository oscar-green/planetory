import { afterEach, expect, test, vi } from 'vitest'
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from '../src/index.js'
import { configureDevelopment } from '../src/runtime.js'

const data = {
  key: 'test',
  width: 2,
  height: 1,
  field: new Uint8Array(8),
  biomes: new Uint8Array(8),
  biomeWeights: new Uint8Array(16),
}
vi.mock('../src/surface/loader.js', () => ({
  requestPlanetPixels: () => ({ data: Promise.resolve(data), cancel() {} }),
}))
vi.mock('../src/shaderPreparation.js', () => ({ compileForTarget: async () => {} }))

afterEach(() => {
  configureDevelopment()
  vi.unstubAllGlobals()
})

test('disposal cancels an active valley tuning worker and rejects readiness', async () => {
  configureDevelopment(name => ({ lookTuning: '1', 'p.valleys': '2', planetOff: 'air,weather' })[name])
  const terminate = vi.fn()
  const requested = Promise.withResolvers<void>()
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      postMessage() {
        requested.resolve()
      }
    },
  )
  const renderer = { extensions: { has: () => false }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer
  const system = createPlanetSystem(renderer, newWorld('continents', 3), { quality: 'low', sky: false })
  const readiness = system.ready.catch(error => error)
  await requested.promise
  await system.dispose()
  expect(terminate).toHaveBeenCalledOnce()
  expect(await readiness).toEqual(new Error('Planet preparation cancelled'))
})
