import { expect, test, vi } from 'vitest'
import * as THREE from 'three'
import {
  CELESTIAL_EMITTER_LAYER,
  changeKind,
  createBlueprint,
  createBlueprintPreview,
  createPlanetSystem,
  isStarBody,
  newWorld,
  parseWorld,
  preloadPlanet,
  resolveWorld,
  WorldError,
  worldFromJson,
  worldFromParams,
  worldToJson,
  worldToParams,
} from '../src/index.js'
import { createPlanetBody } from '../src/generator/body.js'
import { testRenderer } from './renderer.js'

const star = newWorld('star', 7, 'blue')
const custom = parseWorld({ ...star, colors: { star: '#ff33AA' }, intensity: 1.8, corona: 0.4, rays: 0.65 })

test('star colours and emission survive saving, previews and kind changes', () => {
  expect(worldFromJson(worldToJson(custom))).toEqual(custom)
  expect(worldFromParams(worldToParams(custom))).toEqual(custom)
  const { body, defaults } = resolveWorld(custom)
  expect(isStarBody(body)).toBe(true)
  expect(defaults.colors.star).toBe('#66afff')
  const emission = { color: '#ff33aa', intensity: 1.8, corona: 0.4, rays: 0.65 }
  expect(body).toMatchObject({ kind: 'star', ...emission })
  for (const blueprint of [createBlueprintPreview(custom), createBlueprint(custom, { reuse: createBlueprint(star) })]) {
    expect(blueprint).toMatchObject({ body: 'star', ...emission, moons: [], rings: [] })
  }
  const planet = {
    ...newWorld('giant', 7),
    spin: 3,
    moons: 1,
    airDensity: 2,
    colors: { sun: '#ffddee' },
    rings: [{ inner: 1.3, outer: 2, opacity: 1, color: '#ffffff' }],
  }
  expect(changeKind(planet, 'star')).toEqual({ ...newWorld('star', 7), spin: 3 })
  expect(changeKind(custom, 'continents')).toEqual(newWorld('continents', 7))
  for (const bad of [
    { moons: 1 },
    { rings: planet.rings },
    { bands: 7 },
    { seaLevel: 0.4 },
    { colors: { sun: '#000000' } },
    { intensity: -1 },
    { corona: 4 },
    { rays: 1.01 },
  ]) {
    expect(() => parseWorld({ ...star, ...bad })).toThrow(WorldError)
  }
  expect(() => resolveWorld(star, createPlanetBody({ id: 'planet', seed: 7 }))).toThrow(WorldError)
})

test('a star prepares without workers and updates its disc and corona together', async () => {
  const handle = preloadPlanet(star)
  await handle.ready
  handle.cancel()
  const system = createPlanetSystem(testRenderer(), star, { sky: false, quality: 'low' })
  try {
    await system.ready
    const mesh = system.planet
    const shell = mesh.getObjectByName('corona') as THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
    expect(mesh.visible).toBe(true)
    expect(system.moons).toHaveLength(0)
    expect(system.ring).toBeUndefined()
    expect(system.canApply(custom)).toBe(true)
    system.apply(custom)
    for (const part of [mesh, shell]) {
      expect(part.layers.isEnabled(CELESTIAL_EMITTER_LAYER)).toBe(true)
      const u = part.material.uniforms
      expect(u.uStarColor.value.getHexString()).toBe('ff33aa')
      expect(u.uIntensity.value).toBe(1.8)
      expect(u.uCorona.value).toBe(0.4)
      expect(u.uSun).toBeUndefined()
    }
    const u = shell.material.uniforms
    expect(u.uRays.value).toBe(0.65)
    system.apply({ ...custom, rays: 0 })
    expect(u.uRays.value).toBe(0)
    expect(u.uCorona.value).toBe(0.4)
    system.apply({ ...custom, corona: 0 })
    expect(u.uRays.value).toBe(0.65)
    expect(u.uCorona.value).toBe(0)
    const camera = new THREE.PerspectiveCamera()
    system.update(camera, 10)
    const drift = mesh.material.uniforms.uDrift.value.clone()
    system.update(camera, 20)
    expect(mesh.material.uniforms.uDrift.value).not.toEqual(drift)
    system.update(camera, 10)
    expect(mesh.material.uniforms.uDrift.value).toEqual(drift)
    const red = newWorld('star', 7, 'red')
    expect(system.canApply(red)).toBe(true)
    system.apply(red)
    expect(u.uRays.value).toBe(0.2)
    expect(shell.material.uniforms.uStarColor.value.getHexString()).toBe('ff4726')
    expect(system.canApply({ ...star, seed: 8 })).toBe(false)
    const dispose = vi.spyOn(shell.material, 'dispose')
    await system.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  } finally {
    await system.dispose()
  }
})
