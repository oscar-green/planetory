import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as THREE from 'three'
import { configurePlanetory, createPlanetSystem, type PlanetSystem } from '../src/index.js'
import { isGasBody, planetBodyKey, type PlanetBody } from '../src/generator/body.js'
import { AIR_TABLE_LENGTH, airOptics, airOpticsKey, type PlanetAir } from '../src/surface/airTables.js'
import { testRenderer } from './renderer.js'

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
  const commands: { frame: number; target: THREE.WebGLRenderTarget | null; scene: THREE.Object3D }[] = []
  const renderer = testRenderer(float)
  renderer.setRenderTarget(destination, 2, 1)
  renderer.render = scene => {
    commands.push({ frame, target: renderer.getRenderTarget(), scene })
  }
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
  void waiting.catch(() => {})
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

test.each([true, false])('gas weather follows the clock after ready in bounded steps (float targets: %s)', async float => {
  const recording = recordingRenderer(float)
  const system = createPlanetSystem(recording.renderer, { kind: 'giant', seed: 7 }, { initialTime: 12349.99, sky: false })
  try {
    await ready(system)
    // Both paths warm the visible scene once; only float targets bake the gas simulation.
    const warmup = recording.commands.filter(command => command.scene === system.scene)
    expect(warmup).toHaveLength(1)
    expect(warmup[0].target?.texture.type).toBe(float ? THREE.HalfFloatType : THREE.UnsignedByteType)
    expect(recording.commands.some(command => command.scene !== system.scene)).toBe(float)
    expect(system.planet.material.uniforms.uGasSimTime.value).toBeCloseTo(12349.99 % 240)
    // The prepared step draws nothing more; the next one composes one step and resolves the colour.
    expect(recording.draw(system, 12349.99)).toBe(0)
    expect(recording.draw(system, 12350.01)).toBe(float ? 2 : 0)
    expect(recording.draw(system, 12360)).toBe(0)
    // A jump rebuilds in yielded slices, never inside the drawing frame.
    for (const time of [999999, -1]) {
      const before = recording.commands.length
      expect(recording.draw(system, time)).toBe(0)
      await vi.runAllTimersAsync()
      const rebuild = recording.commands.slice(before)
      expect(rebuild.length > 0).toBe(float)
      for (const slot of new Set(rebuild.map(command => command.frame)))
        expect(rebuild.filter(command => command.frame === slot).length).toBeLessThanOrEqual(16)
      expect(recording.draw(system, time)).toBe(0)
    }
  } finally {
    await system.dispose()
    recording.destination.dispose()
  }
})

test('initialTime rejects non-finite clocks before allocating a system', () => {
  for (const initialTime of [NaN, Infinity, -Infinity])
    expect(() => createPlanetSystem({} as THREE.WebGLRenderer, { kind: 'continents', seed: 7 }, { initialTime })).toThrow(/initialTime/)
})
