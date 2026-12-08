import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { newWorld, type WorldDescription } from '../src/index.js'
import {
  AIR_LUT,
  AIR_TABLE_LENGTH,
  airOptics,
  airOpticsKey,
  buildAirTables,
  packAirTables,
  validAirTables,
  type PlanetAir,
} from '../src/surface/airTables.js'

const earth = airOptics({ scatter: [0.28, 0.55, 1], twilight: [1, 0.48, 0.2], density: 1, height: 0.022, aerosol: 'earth' })
const tables = buildAirTables(earth)
const { disk, ring, phi, theta, ground } = AIR_LUT

function lut(i: number, j: number, k: number) {
  const at = ((k * phi + j) * (disk + ring) + i) * 4
  return Array.from(tables.lut.subarray(at, at + 4))
}

test('air scattering tables are finite, non-negative and transmit at most all light', () => {
  for (const value of tables.lut) assert.ok(Number.isFinite(value) && value >= 0)
  for (let i = 3; i < tables.lut.length; i += 4) assert.ok(tables.lut[i] <= 1)
  assert.ok(validAirTables(packAirTables(tables)), 'Packed half floats pass the worker reply validation')
})

test('air scattering tables light the sun side of the limb and leave the planet shadow dark', () => {
  // Sun perpendicular to the view: the sun-side limb is lit and blue-tinted;
  // the far side of the ring lies in the planet's shadow.
  const lit = lut(disk + 2, 0, Math.floor((theta - 1) / 2)),
    shadowed = lut(disk + 2, phi - 1, Math.floor((theta - 1) / 2))
  assert.ok(lit[2] > lit[0])
  assert.ok(shadowed[0] + shadowed[1] + shadowed[2] < (lit[0] + lit[1] + lit[2]) * 0.05)
})

test('air scattering tables give a zenith sun the authored ground colour and no sun below the horizon', () => {
  const zenith = Array.from(tables.ground.subarray((ground - 1) * 4, ground * 4 - 1)),
    below = Array.from(tables.ground.subarray(4, 7))
  zenith.forEach(channel => assert.ok(Math.abs(channel - 1) < 1e-5))
  below.forEach(channel => assert.equal(channel, 0))
})

test('table speedups keep the tables bit-identical', () => {
  // Digests of the tables before the inner loop was tidied; the optics must never drift.
  const airs = {
    '40f316f82a888642': { scatter: [0.28, 0.55, 1], twilight: [1, 0.48, 0.2], density: 1, height: 0.022, aerosol: 'earth' },
    '053c66e97c3b7ca4': { scatter: [1, 0.4, 0.2], twilight: [0.3, 0.5, 1], density: 2.3, height: 0.03, aerosol: 'dust' },
    '8080e725a6687a89': { scatter: [0.6, 0.2, 1], twilight: [1, 0.5, 0.3], density: 0.4, height: 0.018, aerosol: 'alien' },
  } as const
  for (const [digest, air] of Object.entries(airs)) {
    const built = buildAirTables(airOptics(air))
    const hash = createHash('sha256').update(new Uint8Array(built.lut.buffer)).update(new Uint8Array(built.ground.buffer))
    assert.equal(hash.digest('hex').slice(0, 16), digest, air.aerosol)
  }
})

describe('live air', () => {
  class FakeWorker {
    static instances: FakeWorker[] = []
    static broken = false
    onmessage?: ((event: { data: unknown }) => void) | null
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() {
      if (FakeWorker.broken) throw new Error('No workers here')
      FakeWorker.instances.push(this)
    }
  }
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    FakeWorker.instances = []
    FakeWorker.broken = false
    vi.stubGlobal('Worker', FakeWorker)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const world = { ...newWorld('continents', 7), moons: 0 }
  const withAir = (colour: string, density = 1) => ({ ...world, airDensity: density, colors: { air: colour } })
  async function setup() {
    const { testRenderer } = await import('./renderer.js')
    const renderer = testRenderer()
    const { configurePlanetory } = await import('../src/runtime.js')
    configurePlanetory({
      requestFrame: callback => {
        let cancelled = false
        void Promise.resolve().then(() => {
          if (!cancelled) callback(0)
        })
        return () => {
          cancelled = true
        }
      },
    })
    const { createPlanetSystem } = await import('../src/system.js')
    const { airTextureKeys } = await import('../src/surface/airScattering.js')
    const { planetBodyKey } = await import('../src/generator/body.js')
    const build = (next: WorldDescription) => {
      const system = createPlanetSystem(renderer, next, { quality: 'low', sky: false })
      system.ready.catch(() => {})
      return system
    }
    const keyOf = (system: { resolved: { style: { air: PlanetAir } } }) => airOpticsKey(airOptics(system.resolved.style.air))
    /** A worker waiting on a request of `kind`, and that request. */
    const busy = (kind = 'air') => {
      const request = (w: FakeWorker) => w.postMessage.mock.lastCall?.[0] as { kind: string; air: PlanetAir }
      const worker = FakeWorker.instances.find(w => w.onmessage && request(w).kind === kind)
      return worker && { worker, request: request(worker) }
    }
    const answerAir = async () => {
      const { worker, request } = busy()!
      const key = airOpticsKey(airOptics(request.air))
      worker.onmessage!({ data: { data: { key, tables: new Uint16Array(AIR_TABLE_LENGTH) } } })
      await vi.advanceTimersByTimeAsync(0)
      return key
    }
    const answerSurface = async (system: ReturnType<typeof build>) => {
      const { worker } = busy('surface')!
      const body = system.resolved.body,
        field = new Uint8Array(1024 * 512 * 4)
      const data = {
        key: planetBodyKey(body),
        width: 1024,
        height: 512,
        field,
        biomes: field.slice(),
        biomeWeights: new Uint8Array(field.length * 2),
      }
      worker.onmessage!({ data: { data: { ...data, air: new Uint16Array(AIR_TABLE_LENGTH), airKey: keyOf(system) } } })
      await vi.advanceTimersByTimeAsync(100)
      await system.ready
    }
    const uniforms = (system: ReturnType<typeof build>) => system.planet.material.uniforms
    return { build, keyOf, busy, answerAir, answerSurface, uniforms, airTextureKeys }
  }

  test('an air edit swaps tables, lease and analytic air together, coalescing a drag into one request at a time', async () => {
    const { build, keyOf, busy, answerAir, answerSurface, uniforms, airTextureKeys } = await setup()
    const system = build(withAir('#4488ff'))
    await vi.advanceTimersByTimeAsync(0)
    await answerSurface(system)
    const built = keyOf(system),
      lut = uniforms(system).uAirLut.value as THREE.Texture,
      scatter = (uniforms(system).uAirScatter.value as THREE.Vector3).clone()
    expect(airTextureKeys()).toEqual([built])
    const disposed = vi.fn()
    lut.addEventListener('dispose', disposed)
    // A drag: many edits, one request in flight; the old air stays whole until tables arrive.
    for (let i = 0; i < 20; i++) system.apply(withAir(`#${(0x203040 + i * 0x050301).toString(16)}`, 0.5 + i * 0.05))
    await vi.advanceTimersByTimeAsync(0)
    const airRequests = () => FakeWorker.instances.flatMap(w => w.postMessage.mock.calls).filter(([r]) => r.kind === 'air')
    expect(airRequests()).toHaveLength(1)
    expect(uniforms(system).uAirLut.value).toBe(lut)
    expect(uniforms(system).uAirScatter.value).toEqual(scatter)
    // The first reply is for superseded air: dropped, and the newest is asked for.
    const stale = await answerAir()
    expect(stale).not.toBe(keyOf(system))
    expect(uniforms(system).uAirLut.value).toBe(lut)
    expect(airRequests()).toHaveLength(2)
    expect(await answerAir()).toBe(keyOf(system))
    expect(busy()).toBeUndefined()
    expect(airTextureKeys()).toEqual([keyOf(system)])
    expect(disposed).toHaveBeenCalledOnce()
    // Uniforms now match a fresh build of the same world.
    const fresh = build(system.resolved.world)
    await vi.advanceTimersByTimeAsync(0)
    // Same CPU field, different initial air: only the new air variant is generated.
    expect(busy('surface')).toBeUndefined()
    expect(airRequests()).toHaveLength(3)
    expect(await answerAir()).toBe(keyOf(fresh))
    await vi.advanceTimersByTimeAsync(100)
    await fresh.ready
    for (const name of ['uAirScatter', 'uAirTwilight', 'uAirDensity', 'uAirHeight', 'uShellScale', 'uAirTop'])
      expect(uniforms(system)[name].value, name).toEqual(uniforms(fresh)[name].value)
    expect(uniforms(system).uAirDensity.value).not.toBe(1)
    await fresh.dispose()
    // Back to the built air: no request when the optics are already on screen or shared.
    system.apply(withAir('#4488ff'))
    const other = build(withAir('#4488ff'))
    await vi.advanceTimersByTimeAsync(0)
    await answerAir()
    // The host preload lease shares this body's completed CPU data with the new system.
    expect(busy('surface')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    await other.ready
    expect(uniforms(other).uField.value.image.data).toBe(uniforms(system).uField.value.image.data)
    system.apply(withAir('#4488ff'))
    expect(airRequests()).toHaveLength(4)
    expect(airTextureKeys()).toEqual([built])
    await system.dispose()
    await other.dispose()
    expect(airTextureKeys()).toEqual([])
  })

  test('an air edit before ready ends up shown, and a failed request keeps the old air', async () => {
    const { build, keyOf, busy, answerAir, answerSurface, uniforms, airTextureKeys } = await setup()
    const system = build(world)
    await vi.advanceTimersByTimeAsync(0)
    // The surface worker is busy, so the tables come from a second worker; they land before install.
    system.apply(withAir('#ff8844'))
    await vi.advanceTimersByTimeAsync(0)
    await answerAir()
    await answerSurface(system)
    expect(airTextureKeys()).toEqual([keyOf(system)])
    const lut = uniforms(system).uAirLut.value,
      scatter = (uniforms(system).uAirScatter.value as THREE.Vector3).clone()
    // The idle worker fails and no new one can start.
    FakeWorker.broken = true
    expect(() => system.apply(withAir('#22ff22'))).not.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    busy()!.worker.onmessage!({ data: { error: 'Out of memory' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(busy()).toBeUndefined()
    expect(uniforms(system).uAirLut.value).toBe(lut)
    expect(uniforms(system).uAirScatter.value).toEqual(scatter)
    // The next edit tries again.
    FakeWorker.broken = false
    system.apply(withAir('#22ff23'))
    await vi.advanceTimersByTimeAsync(0)
    expect(await answerAir()).toBe(keyOf(system))
    expect(airTextureKeys()).toEqual([keyOf(system)])
    await system.dispose()
    expect(airTextureKeys()).toEqual([])
  })
})
