import { afterEach, expect, test, vi } from 'vitest'
import { frameQuery, readSettings, settingsQuery } from '../lab/viewer/settings.js'
import { configurePlanetory, newWorld, resolveWorld } from '../src/index.js'
import { configureDevelopment } from '../src/runtime.js'
import { createFramePreparation } from '../src/framePreparation.js'
import { createSurfaceView } from '../src/surface/view.js'
import { requestPlanetPixels } from '../src/surface/loader.js'

afterEach(() => {
  configurePlanetory({})
  configureDevelopment()
})

test('development switches tune shaders after import and defaults remain unchanged', () => {
  const { body, style } = resolveWorld(newWorld('islands', 4))
  const make = () => createSurfaceView(1, body, { uniforms: {}, declarations: '', enabled: false }, { quality: 'high', style })
  const original = make()
  configureDevelopment(name => ({ lookTuning: '1', 'p.glintBrightness': '2' })[name])
  const tuned = make()
  configureDevelopment()
  const restored = make()
  try {
    expect(tuned.mesh.material.fragmentShader).toContain('(3.6*2.000000)')
    expect(tuned.mesh.material.fragmentShader).not.toEqual(original.mesh.material.fragmentShader)
    expect(restored.mesh.material.fragmentShader).toEqual(original.mesh.material.fragmentShader)
  } finally {
    original.dispose()
    tuned.dispose()
    restored.dispose()
  }
})

test.each([
  ['kind=continents&seed=8&aurora=1', 'auroraLight(n,true)'],
  ['kind=continents&seed=8&cityLights=1', 'gl_FragColor.rgb+=glow*night'],
  ['kind=continents&seed=8&style=lit', 'gl_FragColor.rgb+=glow*night'],
  ['kind=hot-giant&seed=8', 'uGasLook.z*'],
])('the lab night-side switch controls renderer emission for %s', (worldParams, emission) => {
  for (const off of ['', '&off=night', '']) {
    const settings = readSettings(`?${worldParams}${off}`)
    const address = new URLSearchParams(frameQuery(settings))
    configureDevelopment(name => address.get(name) ?? undefined)
    const { body, style } = resolveWorld(settings.world)
    const view = createSurfaceView(1, body, { uniforms: {}, declarations: '', enabled: false }, { quality: 'low', style })
    try {
      expect(view.mesh.material.fragmentShader.includes(emission)).toBe(!off)
    } finally {
      view.dispose()
    }
  }
})

test('a supplied frame clock is used and cancellation releases its pending callback', async () => {
  const cancel = vi.fn()
  const clock = vi.fn(() => cancel)
  const preparation = createFramePreparation(clock)
  const work = vi.fn()
  const step = preparation.step(work)
  const rejected = expect(step).rejects.toThrow('cancelled')
  expect(clock).toHaveBeenCalledOnce()
  preparation.cancel()
  await rejected
  expect(cancel).toHaveBeenCalledOnce()
  expect(work).not.toHaveBeenCalled()
})

test('a caller-supplied surface worker owns the request and cancellation', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null }
  const factory = vi.fn(() => worker as unknown as Worker)
  configurePlanetory({ surfaceWorker: factory })
  const { body } = resolveWorld(newWorld('islands', 4))
  const request = requestPlanetPixels(body)
  const rejected = expect(request.data).rejects.toThrow('cancelled')
  await Promise.resolve()
  expect(factory).toHaveBeenCalledOnce()
  expect(worker.postMessage).toHaveBeenCalledWith({ kind: 'surface', body, air: undefined })
  request.cancel()
  await rejected
  expect(worker.terminate).toHaveBeenCalledOnce()
})

test('older weather speed links open with independent controls and round-trip as world settings', () => {
  const s = readSettings('?kind=continents&seed=1&p.weatherSpeed=1.5')
  expect(s.world).toMatchObject({ windSpeed: 1.5, weatherChange: 1.5 })
  const query = settingsQuery(s)
  expect(query.has('p.weatherSpeed')).toBe(false)
  expect(readSettings(query.toString()).world).toEqual(s.world)
  expect(readSettings('?kind=continents&seed=1&p.weatherSpeed=1&weatherChange=0').world.weatherChange).toBe(0)
  expect(readSettings('?kind=hot-giant&seed=1&p.weatherSpeed=1.5').world.windSpeed).toBeUndefined()
})
