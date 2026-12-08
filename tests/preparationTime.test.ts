import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as THREE from 'three'
import { configurePlanetory, createPlanetSystem, type PlanetSystem } from '../src/index.js'
import { isGasBody, planetBodyKey, type PlanetBody } from '../src/generator/body.js'
import { AIR_TABLE_LENGTH, airOptics, airOpticsKey, type PlanetAir } from '../src/surface/airTables.js'

// Only the CPU worker is replaced. Exercise the real system, surface hooks,
// simulation scheduling, render-target selection and preparation clock.
vi.mock('../src/surface/loader.js', () => ({
  requestPlanetPixels: (body: PlanetBody, air?: PlanetAir) => ({
    data: Promise.resolve({
      key: planetBodyKey(body),
      width: 1024,
      height: 512,
      field: isGasBody(body) ? new Uint16Array(2097152) : new Uint8Array(2097152),
      ...(isGasBody(body) ? {} : { biomes: new Uint8Array(2097152) }),
      ...(air ? { air: new Uint16Array(AIR_TABLE_LENGTH), airKey: airOpticsKey(airOptics(air)) } : {}),
    }),
    cancel: vi.fn(),
  }),
}))

let frame = 0
beforeEach(() => {
  vi.useFakeTimers()
  frame = 0
  configurePlanetory({
    requestFrame: callback => {
      const timer = setTimeout(() => {
        frame++
        callback(frame * 16)
      }, 0)
      return () => clearTimeout(timer)
    },
  })
})
afterEach(() => {
  configurePlanetory({})
  vi.useRealTimers()
})

function recordingRenderer(float = true) {
  const destination = new THREE.WebGLRenderTarget(1, 1)
  let target: THREE.WebGLRenderTarget | null = destination,
    face = 2,
    mip = 1
  const commands: { frame: number; target: THREE.WebGLRenderTarget | null }[] = []
  const renderer = {
    autoClear: true,
    extensions: { has: () => float },
    capabilities: { getMaxAnisotropy: () => 1 },
    domElement: new EventTarget(),
    getContext: () => ({ isContextLost: () => false }),
    getPixelRatio: () => 1,
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    setRenderTarget: (value: THREE.WebGLRenderTarget | null, f = 0, m = 0) => {
      target = value
      face = f
      mip = m
    },
    compileAsync: vi.fn(async () => {}),
    render: () => {
      commands.push({ frame, target })
    },
  } as unknown as THREE.WebGLRenderer
  const draw = (system: PlanetSystem, time: number) => {
    system.update(new THREE.PerspectiveCamera(), time)
    const before = commands.length
    system.planet.onBeforeRender(
      renderer,
      system.scene,
      new THREE.PerspectiveCamera(),
      system.planet.geometry,
      system.planet.material,
      null as never,
    )
    expect(renderer.getRenderTarget()).toBe(destination)
    expect(renderer.getActiveCubeFace()).toBe(2)
    expect(renderer.getActiveMipmapLevel()).toBe(1)
    return commands.length - before
  }
  return { renderer, commands, draw, destination }
}

async function ready(system: PlanetSystem) {
  const waiting = system.ready
  await vi.runAllTimersAsync()
  await waiting
}

test.each([12349.99, -12340.01])('ready at host time %s avoids arrival baking, including across a snapshot boundary', async initialTime => {
  const recording = recordingRenderer()
  const system = createPlanetSystem(recording.renderer, { kind: 'continents', seed: 7 }, { initialTime, sky: false, quality: 'low' })
  try {
    await ready(system)
    expect(recording.commands.length).toBeGreaterThan(0)
    expect(new Set(recording.commands.map(command => command.frame)).size).toBeGreaterThan(6)
    expect(recording.draw(system, initialTime)).toBeLessThanOrEqual(1)
    // Preparation keeps its existing bound: the final wind face can share a slot with three snapshot faces.
    for (const slot of new Set(recording.commands.map(command => command.frame)))
      expect(recording.commands.filter(command => command.frame === slot).length).toBeLessThanOrEqual(4)
    // Arrive just after the boundary, then continue through several handoffs.
    expect(recording.draw(system, initialTime + 0.02)).toBeLessThanOrEqual(1)
    for (let time = initialTime + 1; time < initialTime + 40; time += 1 / 30) expect(recording.draw(system, time)).toBeLessThanOrEqual(1)
  } finally {
    await system.dispose()
    recording.destination.dispose()
  }
})

test('omitting initialTime still prepares zero, and an unprepared clock jump requires catch-up', async () => {
  const recording = recordingRenderer()
  const system = createPlanetSystem(recording.renderer, { kind: 'continents', seed: 7 }, { sky: false, quality: 'low' })
  try {
    await ready(system)
    expect(recording.draw(system, 0)).toBeLessThanOrEqual(1)
    expect(recording.draw(system, 12349.99)).toBeGreaterThan(1)
    expect(recording.draw(system, 12349.99)).toBeLessThanOrEqual(1)
  } finally {
    await system.dispose()
    recording.destination.dispose()
  }
})

test.each([true, false])('gas weather needs no clock-dependent bake after ready (float targets: %s)', async float => {
  const recording = recordingRenderer(float)
  const system = createPlanetSystem(recording.renderer, { kind: 'giant', seed: 7 }, { initialTime: 12349.99, sky: false })
  try {
    await ready(system)
    expect(recording.commands.length > 0).toBe(float)
    expect(system.planet.material.uniforms.uGasSimTime.value).toBeCloseTo(12349.99 % 240)
    for (const time of [12349.99, 12350.01, 12360, 999999, -1]) expect(recording.draw(system, time)).toBe(0)
  } finally {
    await system.dispose()
    recording.destination.dispose()
  }
})

test('initialTime rejects non-finite clocks before allocating a system', () => {
  for (const initialTime of [NaN, Infinity, -Infinity])
    expect(() => createPlanetSystem({} as THREE.WebGLRenderer, { kind: 'continents', seed: 7 }, { initialTime })).toThrow(/initialTime/)
})
