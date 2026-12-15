import { afterEach, expect, test, vi } from 'vitest'
import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { CELESTIAL_EMITTER_LAYER, configurePlanetory, createPlanetSystem, preloadPlanet, resolveWorld, WorldError } from '../src/index.js'
import { createPlanetBody, isGasBody, parsePlanetBody, planetBodyKey } from '../src/generator/body.js'
import { generatePlanetPixels } from '../src/generator/surfaceField.js'
import { defaultPlanetStyle } from '../src/kinds.js'
import { createFramePreparation } from '../src/framePreparation.js'
import { acquirePlanetPixels } from '../src/preload.js'
import { AIR_TABLE_LENGTH, airOptics, airOpticsKey } from '../src/surface/airTables.js'
import { testRenderer as renderer } from './renderer.js'

const world = { kind: 'continents', seed: 7, moons: 2, rings: [{ inner: 1.4, outer: 2.4, opacity: 0.8, color: '#ffffff' }] } as const
const camera = new THREE.PerspectiveCamera()
camera.position.set(0, 0, 40)

afterEach(() => configurePlanetory({}))

test('0.1.3 saved bodies parse unchanged and retain every canonical field and biome byte', () => {
  // Captured by building git archive 25912c9, then calling the named creator and generatePlanetPixels.
  const { fixtures } = JSON.parse(readFileSync('tests/fixtures/bodies-0.1.3.json', 'utf8'))
  const hash = (data: Uint8Array | Uint16Array) =>
    createHash('sha256')
      .update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
      .digest('hex')
  for (const fixture of fixtures) {
    const body = parsePlanetBody(fixture.body)
    expect(body).toEqual(fixture.body)
    const data = generatePlanetPixels(body)
    expect(hash(data.field), body.id).toBe(fixture.field)
    if (data.biomes) expect(hash(data.biomes), body.id).toBe(fixture.biomes)
  }
})

test('saved geography wins over world generation settings; the world supplies style, palette and companions', async () => {
  const body = createPlanetBody({ id: 'durable', seed: 411, family: 'island' })
  const look = {
    ...world,
    seaLevel: 0.1,
    warmth: 0.4,
    moisture: 0.1,
    plates: 4,
    cloudCover: 0,
    colors: { ocean: '#123456', lava: '#ff0000' },
  }
  const resolved = resolveWorld(look, body)
  expect(isGasBody(resolved.body)).toBe(false)
  if (isGasBody(body) || !('terrain' in resolved.body)) throw new Error('Expected solid')
  expect(resolved.body.terrain).toEqual(body.terrain)
  expect(resolved.body.climate).toEqual(body.climate)
  expect(resolved.body.clouds).toEqual(body.clouds)
  expect(resolved.body.palette.ocean).toBe('#123456')
  expect(resolved.style.colours?.lava).toEqual([1, 0, 0])
  expect(resolved.moons).toBe(2)
  expect(resolved.rings).toEqual(world.rings)
  const system = createPlanetSystem(renderer(), look, { body, sky: false, quality: 'low' })
  void system.ready.catch(() => {})
  expect(system.resolved.body).toEqual(resolved.body)
  system.apply({ ...look, spin: 2 })
  expect(system.resolved.body).toEqual(resolved.body)
  await system.dispose()
  const gas = createPlanetBody({ id: 'gas', seed: 2, gas: 'lagoon' })
  expect(() => resolveWorld(world, gas)).toThrow(WorldError)
  expect(() => resolveWorld(null as never)).toThrow(WorldError)
  expect(() => createPlanetSystem(renderer(), null as never)).toThrow(WorldError)
  expect(() => createPlanetSystem(renderer(), { kind: 'giant', seed: 3 }, { body })).toThrow(WorldError)
})

test('a body alone chooses the plain family or gas-palette look without rerolling it', async () => {
  for (const options of [{ family: 'cold-steppe' }, { family: 'alien' }, { gas: 'cobalt' }, { gas: 'ember' }] as const) {
    const body = createPlanetBody({ id: 'plain', seed: 23, ...options })
    const resolved = resolveWorld(body)
    expect(resolved.body).toEqual(body)
    const plain = defaultPlanetStyle(body)
    expect(resolved.style.look).toEqual(plain.look)
    expect(resolved.style.air).toEqual(plain.air)
    expect(resolved.style.gas).toEqual(plain.gas)
    const system = createPlanetSystem(renderer(), body, { sky: false, quality: 'low' })
    void system.ready.catch(() => {})
    expect(system.resolved).toEqual(resolved)
    await system.dispose()
  }
})

test('host orientation and companion plane drive lighting and shadows under transformed parents', async () => {
  const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, 0.4, 0.9))
  const companionPlane = new THREE.Vector3(1, 2, -3)
  const sun = new THREE.Vector3(1, 0, 0)
  const system = createPlanetSystem(renderer(), world, { orientation, companionPlane, sun, sky: false, quality: 'low' })
  void system.ready.catch(() => {})
  try {
    const parent = new THREE.Group()
    parent.add(system.scene)
    parent.rotation.set(0.3, 0.4, 0.5)
    parent.position.set(50, -30, 20)
    system.scene.scale.setScalar(0.3)
    const uniforms = system.planet.material.uniforms
    for (const time of [0, 20]) {
      system.update(camera, time)
      expect(system.planet.quaternion.angleTo(orientation)).toBeLessThan(1e-7)
      expect(
        uniforms.uSun.value.distanceTo(sun.clone().applyQuaternion(system.planet.getWorldQuaternion(new THREE.Quaternion()).invert())),
      ).toBeLessThan(1e-7)
      expect(uniforms.uRingNormal.value.distanceTo(companionPlane.clone().normalize())).toBeLessThan(1e-7)
      const ringNormal = new THREE.Vector3(0, 0, 1)
        .transformDirection(system.ring!.matrixWorld)
        .transformDirection(system.scene.matrixWorld.clone().invert())
      expect(ringNormal.distanceTo(companionPlane.clone().normalize())).toBeLessThan(1e-7)
      for (const moon of uniforms.uMoons.value as THREE.Vector4[]) {
        expect(Math.abs(new THREE.Vector3(moon.x, moon.y, moon.z).dot(companionPlane))).toBeLessThan(1e-5)
      }
    }
    orientation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 2)
    companionPlane.set(0, -1, 0)
    system.update(camera, 20)
    expect(system.planet.quaternion.angleTo(orientation)).toBeLessThan(1e-7)
    expect(uniforms.uRingNormal.value.distanceTo(companionPlane)).toBeLessThan(1e-7)
    expect(system.ring!.getWorldQuaternion(new THREE.Quaternion()).length()).toBeCloseTo(1)
    system.ring!.visible = false
    system.moons[0].visible = false
    system.update(camera, 20)
    expect(uniforms.uRingOuter.value).toBe(0)
    expect(uniforms.uMoons.value[0].w).toBe(0)
    expect(uniforms.uMoons.value[1].w).toBeGreaterThan(0)
    system.ring!.visible = system.moons[0].visible = true
    system.update(camera, 20)
    expect(uniforms.uRingOuter.value).toBeGreaterThan(0)
    expect(uniforms.uMoons.value[0].w).toBeGreaterThan(0)
  } finally {
    await system.dispose()
  }
})

test('shadow escape hatch gives companions unpatched stock materials and keeps emitter selection', async () => {
  for (const shadows of [true, false]) {
    const system = createPlanetSystem(renderer(), world, { shadows, sky: false, quality: 'low' })
    void system.ready.catch(() => {})
    try {
      for (const mesh of [system.ring!, ...system.moons])
        expect(mesh.material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile).toBe(!shadows)
      expect(system.planet.material.fragmentShader.includes('vicinityRingShade')).toBe(shadows)
      const emitters: THREE.Object3D[] = []
      system.scene.traverse(object => {
        if (object.layers.isEnabled(CELESTIAL_EMITTER_LAYER)) emitters.push(object)
      })
      expect(emitters.length).toBeGreaterThan(0)
      expect(emitters.every(object => object.layers.isEnabled(0))).toBe(true)
      expect(system.planet.layers.isEnabled(CELESTIAL_EMITTER_LAYER)).toBe(false)
      for (const object of [system.planet, ...system.moons]) object.layers.enable(9)
      system.update(camera, 1)
      for (const object of [system.planet, ...system.moons]) {
        expect(object.layers.isEnabled(9)).toBe(true)
        expect(object.layers.isEnabled(0)).toBe(true)
      }
    } finally {
      await system.dispose()
    }
  }
})

test('public host frame scheduler gates preparation and cancels outstanding callbacks', async () => {
  let callback!: FrameRequestCallback
  const cancel = vi.fn()
  const schedule = vi.fn((next: FrameRequestCallback) => {
    callback = next
    return cancel
  })
  configurePlanetory({ requestFrame: schedule })
  const steps = createFramePreparation()
  const work = vi.fn()
  const first = steps.step(work)
  expect(work).not.toHaveBeenCalled()
  callback(123)
  await first
  expect(work).toHaveBeenCalledOnce()
  const next = steps.step(work)
  const rejected = expect(next).rejects.toThrow('cancelled')
  steps.cancel()
  await rejected
  expect(schedule).toHaveBeenCalledTimes(2)
  expect(cancel).toHaveBeenCalledOnce()
})

// A protocol peer, not a renderer: success and ownership tests need no DOM or GPU.
class WorkerPeer {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror = null
  postMessage = vi.fn()
  terminate = vi.fn()
}

test('CPU preload is shared while pending, reusable after completion, and survives release by another owner', async () => {
  const worker = new WorkerPeer()
  configurePlanetory({ surfaceWorker: () => worker as unknown as Worker })
  const body = createPlanetBody({ id: 'preload-gas', seed: 61, gas: 'lagoon' })
  const preload = preloadPlanet(body)
  const other = preloadPlanet(body)
  await Promise.resolve()
  expect(worker.postMessage).toHaveBeenCalledTimes(1)
  const cancelled = expect(other.ready).rejects.toThrow('cancelled')
  other.cancel()
  await cancelled
  expect(worker.terminate).not.toHaveBeenCalled()
  const data = generatePlanetPixels(body)
  worker.onmessage!({ data: { data } })
  await preload.ready
  const system = createPlanetSystem(renderer(), body, { sky: false, quality: 'low' })
  preload.cancel()
  await system.ready
  expect(worker.postMessage).toHaveBeenCalledTimes(1)
  expect(system.planet.material.uniforms.uField.value.image.data).toBe(data.field)
  await system.dispose()
  // All leases released: a later preload makes a new request on the idle worker.
  const fresh = preloadPlanet(body)
  const rejected = expect(fresh.ready).rejects.toThrow('cancelled')
  await Promise.resolve()
  expect(worker.postMessage).toHaveBeenCalledTimes(2)
  fresh.cancel()
  fresh.cancel()
  await rejected
  expect(worker.terminate).toHaveBeenCalledOnce()
})

test('changing air while preloading the same body generates only additional air tables', async () => {
  const workers: WorkerPeer[] = []
  configurePlanetory({
    surfaceWorker: () => {
      const worker = new WorkerPeer()
      workers.push(worker)
      return worker as unknown as Worker
    },
  })
  const first = resolveWorld({ ...world, seed: 918 })
  const second = resolveWorld({ ...world, seed: 918, colors: { air: '#ff0000' } })
  const a = acquirePlanetPixels(first.body, first.style.air)
  const b = acquirePlanetPixels(second.body, second.style.air)
  await Promise.resolve()
  expect(workers.map(w => w.postMessage.mock.calls[0][0].kind)).toEqual(['surface', 'air'])
  const data = {
    key: planetBodyKey(first.body),
    width: 1024,
    height: 512,
    field: new Uint8Array(2097152),
    biomes: new Uint8Array(2097152),
    biomeWeights: new Uint8Array(4194304),
  }
  workers[0].onmessage!({ data: { data } })
  const air = new Uint16Array(AIR_TABLE_LENGTH)
  workers[1].onmessage!({ data: { data: { key: airOpticsKey(airOptics(second.style.air)), tables: air } } })
  const [original, changed] = await Promise.all([a.data, b.data])
  expect(changed.field).toBe(original.field)
  expect(changed.air).toBe(air)
  a.cancel()
  b.cancel()
})

test('a system can adopt pending CPU work before its preload is cancelled', async () => {
  // Occupy an idle peer, if one is available from the preceding test.
  const occupy = preloadPlanet(createPlanetBody({ id: 'occupied', seed: 163, gas: 'lagoon' }))
  await Promise.resolve()
  const worker = new WorkerPeer()
  configurePlanetory({ surfaceWorker: () => worker as unknown as Worker })
  const body = createPlanetBody({ id: 'pending-system', seed: 64, gas: 'lagoon' })
  const preload = preloadPlanet(body)
  const system = createPlanetSystem(renderer(), body, { sky: false, quality: 'low' })
  const cancelled = expect(preload.ready).rejects.toThrow('cancelled')
  preload.cancel()
  await cancelled
  expect(worker.postMessage).toHaveBeenCalledTimes(1)
  expect(worker.terminate).not.toHaveBeenCalled()
  worker.onmessage!({ data: { data: generatePlanetPixels(body) } })
  await system.ready
  expect(system.planet.visible).toBe(true)
  await system.dispose()
  occupy.cancel()
})

test('failed CPU preloads reject all owners and a later call retries', async () => {
  const occupy = preloadPlanet(createPlanetBody({ id: 'occupied-retry', seed: 173, gas: 'lagoon' }))
  await Promise.resolve()
  const workers: WorkerPeer[] = []
  configurePlanetory({
    surfaceWorker: () => {
      const worker = new WorkerPeer()
      workers.push(worker)
      return worker as unknown as Worker
    },
  })
  const body = createPlanetBody({ id: 'failed-preload', seed: 74, gas: 'lagoon' })
  const first = preloadPlanet(body)
  const second = preloadPlanet(body)
  const rejected = Promise.all([
    expect(first.ready).rejects.toThrow('generation failed'),
    expect(second.ready).rejects.toThrow('generation failed'),
  ])
  await Promise.resolve()
  workers[0].onerror!()
  workers[1].onerror!()
  await rejected
  const retry = preloadPlanet(body)
  const cancelled = expect(retry.ready).rejects.toThrow('cancelled')
  await Promise.resolve()
  expect(workers).toHaveLength(3)
  first.cancel()
  second.cancel()
  expect(workers[2].terminate).not.toHaveBeenCalled()
  retry.cancel()
  await cancelled
  occupy.cancel()
})

test('supplying the default companion normal preserves moon phases and shadow positions', async () => {
  const options = { sky: false, quality: 'low' as const, companionPlane: undefined as THREE.Vector3 | undefined }
  const system = createPlanetSystem(renderer(), { kind: 'giant', seed: 7, moons: 4 }, options)
  void system.ready.catch(() => {})
  try {
    system.update(camera, 0)
    const positions = system.moons.map(moon => moon.getWorldPosition(new THREE.Vector3()))
    const shadows = system.planet.material.uniforms.uMoons.value.map((moon: THREE.Vector4) => moon.clone())
    const { axisTilt, axisLongitude } = system.resolved
    options.companionPlane = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(axisTilt, 0, axisLongitude, 'ZXY'))
    system.update(camera, 0)
    for (const [index, moon] of system.moons.entries()) {
      expect(moon.getWorldPosition(new THREE.Vector3()).distanceTo(positions[index])).toBeLessThan(1e-10)
      expect(system.planet.material.uniforms.uMoons.value[index].clone().sub(shadows[index]).length()).toBeLessThan(1e-10)
    }
  } finally {
    await system.dispose()
  }
})

test('Max renders directly at the destination resolution even during high-DPI zoom', async () => {
  const host = renderer(true)
  host.getPixelRatio = () => 3
  host.getDrawingBufferSize = size => size.set(3600, 2400)
  const system = createPlanetSystem(host, world, { quality: 'max', sky: false })
  void system.ready.catch(() => {})
  const eye = new THREE.OrthographicCamera(-3, 3, 2, -2, 1, 200)
  eye.position.z = 100
  system.planet.visible = true
  const targets: (THREE.WebGLRenderTarget | null)[] = []
  host.render = scene => {
    if (scene === system.scene) targets.push(host.getRenderTarget())
  }
  const output = new THREE.WebGLRenderTarget(900, 600)
  try {
    for (const zoom of [1, 2, 2]) {
      eye.zoom = zoom
      eye.updateProjectionMatrix()
      system.update(eye, 0)
      system.render(eye)
    }
    system.render(eye, output)
    expect(targets).toEqual([null, null, null, output])
  } finally {
    output.dispose()
    await system.dispose()
  }
})

test('half refresh follows projected motion and never splits a camera move or edit', async () => {
  const host = renderer(true)
  host.getDrawingBufferSize = size => size.set(1200, 800)
  const system = createPlanetSystem(host, world, { quality: 'low', sky: false })
  void system.ready.catch(() => {})
  const eye = new THREE.PerspectiveCamera(42, 1.5, 0.1, 1000)
  eye.position.z = system.radius * 3.5
  // Only inspect the compositor's draw decisions. No worker pixels or GPU required.
  system.planet.visible = true
  const half = (time: number, camera: THREE.Camera = eye) => {
    let split
    host.render = scene => {
      if (scene === system.scene) split = host.getRenderTarget()?.scissorTest
    }
    system.update(camera, time)
    system.render(camera)
    return split
  }
  try {
    expect(half(0)).toBe(false)
    expect(half(1 / 60)).toBe(true)
    expect(half(1)).toBe(false)
    expect(half(1)).toBe(true)
    eye.position.z = system.radius * 2.9
    expect(half(1)).toBe(false)
    expect(half(1)).toBe(true)
    system.apply({ ...world, colors: { ocean: '#ff4411' } })
    expect(half(1)).toBe(false)
    expect(half(1)).toBe(true)
    system.planet.material.uniforms.uAirLut.value = new THREE.Texture()
    expect(half(1)).toBe(false)
    const flat = new THREE.OrthographicCamera(-18, 18, 12, -12, 0.1, 1000)
    flat.position.z = eye.position.z
    expect(half(1, flat)).toBe(false)
    expect(half(1, flat)).toBe(true)
    system.scene.scale.setScalar(0.7)
    expect(half(1, flat)).toBe(false)
  } finally {
    await system.dispose()
  }
})

test('close views skip hidden stars and limb bloom only while the whole canvas is occluded', async () => {
  const host = renderer(true)
  host.getSize = host.getDrawingBufferSize = size => size.set(1200, 800)
  host.getClearColor = colour => colour.set(0)
  host.getClearAlpha = () => 1
  host.setClearColor = host.clear = host.clearDepth = vi.fn()
  const system = createPlanetSystem(host, world, { quality: 'high' })
  void system.ready.catch(() => {})
  system.planet.visible = true
  const camera = new THREE.OrthographicCamera(-6, 6, 4, -4, 1, 200)
  camera.position.z = 100
  const passes = () => {
    const seen: string[] = []
    host.render = (scene, view) => {
      if (scene === system.scene && view.layers.mask === 1 << CELESTIAL_EMITTER_LAYER) seen.push('bloom')
      if (scene instanceof THREE.Group) seen.push('stars')
    }
    system.update(camera, 0)
    system.render(camera)
    return seen
  }
  try {
    expect(passes()).toEqual([])
    camera.position.x = system.radius * 0.6
    expect(passes()).toEqual(['bloom', 'stars'])
    system.scene.position.x = camera.position.x
    expect(passes()).toEqual([])
    system.scene.scale.x = 0.4
    expect(passes()).toEqual(['bloom', 'stars'])
    system.scene.scale.x = 1
    camera.near = 98
    camera.updateProjectionMatrix()
    expect(passes()).toEqual(['bloom', 'stars'])
    camera.near = 1
    camera.updateProjectionMatrix()
    const emitter = new THREE.Object3D()
    emitter.layers.enable(CELESTIAL_EMITTER_LAYER)
    system.scene.add(emitter)
    expect(passes()).toEqual(['bloom', 'stars'])
    emitter.visible = false
    expect(passes()).toEqual([])
  } finally {
    await system.dispose()
  }
})
