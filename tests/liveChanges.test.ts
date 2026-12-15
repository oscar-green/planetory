import { test, expect } from 'vitest'
import * as THREE from 'three'
import {
  changeKind,
  appliesTo,
  createPlanetSystem,
  newWorld,
  WORLD_KINDS,
  NUMBER_FIELDS,
  COLOR_FIELDS,
  parseWorld,
  worldFromJson,
  worldFromParams,
  worldToJson,
  worldToParams,
  type WorldDescription,
} from '../src/index.js'

const liveNumbers = new Set([
  'ice',
  'desert',
  'vegetation',
  'dust',
  'aurora',
  'auroraSpread',
  'auroraWidth',
  'auroraMotion',
  'cityLights',
  'cityClustering',
  'lava',
  'lightning',
  'cloudCover',
  'storms',
  'windSpeed',
  'weatherChange',
  'shallowGlow',
  'airDensity',
  'streaks',
  'haze',
  'glow',
  'intensity',
  'corona',
  'rays',
  'axisTilt',
  'spin',
  'sunAzimuth',
  'sunElevation',
  'ambient',
  'moons',
  'moonSize',
  'moonDistance',
])
const liveColors = new Set([
  'desert',
  'tundra',
  'rock',
  'snow',
  'grass',
  'forest',
  'jungle',
  'ocean',
  'shallows',
  'tar',
  'air',
  'clouds',
  'aurora',
  'auroraTop',
  'cities',
  'lava',
  'star',
  'sun',
  'moons',
])
// Gas palette and contrast: the uniforms and the gas resolve pass.
for (const key of ['band1', 'band2', 'band3', 'band4', 'storm']) liveColors.add(key)
liveNumbers.add('contrast')
const renderer = { extensions: { has: () => false }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer
function build(world: WorldDescription) {
  const system = createPlanetSystem(renderer, world, { quality: 'low', sky: false })
  system.ready.catch(() => {})
  return system
}

test('canApply handles every numeric and colour field, additions and removals, for every kind', async () => {
  for (const kind of WORLD_KINDS) {
    const world = newWorld(kind.id, 7)
    const numbers = NUMBER_FIELDS.filter(field => appliesTo(field, kind.id))
    const colors = COLOR_FIELDS.filter(field => appliesTo(field, kind.id))
    const explicit = parseWorld({
      ...world,
      ...Object.fromEntries(numbers.map(field => [field.key, field.min])),
      colors: Object.fromEntries(colors.map(field => [field.key, '#123456'])),
    })
    const live = build(world),
      overridden = build(explicit)
    try {
      expect(live.canApply(world)).toBe(true)
      for (const field of numbers) {
        expect(live.canApply({ ...world, [field.key]: field.max }), `${kind.id}/${field.key} add`).toBe(liveNumbers.has(field.key))
        const removed = { ...explicit }
        delete removed[field.key]
        expect(overridden.canApply(removed), `${kind.id}/${field.key} remove`).toBe(liveNumbers.has(field.key))
      }
      for (const field of colors) {
        const next = { ...world, colors: { [field.key]: '#123456' } }
        expect(live.canApply(next), `${kind.id}/${field.key} live colours`).toBe(liveColors.has(field.key))
        const removed = structuredClone(explicit)
        delete removed.colors![field.key]
        expect(overridden.canApply(removed), `${kind.id}/${field.key} remove colour`).toBe(liveColors.has(field.key))
      }
    } finally {
      await live.dispose()
      await overridden.dispose()
    }
  }
})

test('identity, styles, liquid, rings and validation have explicit live-edit semantics', async () => {
  const world = { ...newWorld('continents', 7), moons: 0 }
  const system = build(world)
  try {
    expect(system.canApply(structuredClone(world))).toBe(true)
    expect(system.canApply({ ...world, seed: 8 })).toBe(false)
    for (const kind of WORLD_KINDS) expect(system.canApply(changeKind(world, kind.id))).toBe(kind.id === 'continents')
    const styles = WORLD_KINDS.find(kind => kind.id === 'continents')!.styles
    expect(system.canApply({ ...world, style: styles[0].id })).toBe(true)
    for (const style of styles.slice(1)) expect(system.canApply({ ...world, style: style.id })).toBe(false)
    expect(system.canApply({ ...world, liquid: 'tar' })).toBe(false)
    const ring = { inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }
    for (const change of [{}, { inner: 1.5 }, { outer: 2.6 }, { opacity: 0.4 }, { color: '#123456' }])
      expect(system.canApply({ ...world, rings: [{ ...ring, ...change }] })).toBe(true)
    system.apply({ ...world, rings: [ring] })
    expect(system.canApply(world)).toBe(true)
    for (const invalid of [{ format: 'bad' }, { version: 99 }, { seed: -1 }, { unknown: 1 }, { rings: [{ ...ring, outer: 1 }] }])
      expect(() => system.canApply({ ...world, ...invalid } as WorldDescription)).toThrow()
    // The check remembers what was built, even if a caller applies a world it refused.
    system.apply({ ...world, seed: 8 })
    expect(system.canApply({ ...world, seed: 8 })).toBe(false)
    expect(system.canApply(world)).toBe(true)
  } finally {
    await system.dispose()
  }
  expect(system.canApply(world)).toBe(false)
})

test('a new spin speed keeps the current turn', async () => {
  const world = { ...newWorld('continents', 7), moons: 0 }
  const system = build(world),
    camera = new THREE.PerspectiveCamera()
  try {
    system.update(camera, 5000)
    const turn = system.planet.rotation.y
    system.apply({ ...world, spin: 7 })
    system.update(camera, 5000)
    expect(system.planet.rotation.y).toBeCloseTo(turn, 9)
    system.update(camera, 5001)
    expect(system.planet.rotation.y - turn).toBeCloseTo(system.resolved.spinRate, 9)
  } finally {
    await system.dispose()
  }
})

test('a live edit after disposal leaves the system disposed', async () => {
  const world = { ...newWorld('continents', 7), moons: 0 }
  const system = build(world)
  await system.dispose()
  system.apply({ ...world, moons: 1, colors: { grass: '#123456' } })
  expect(system.moons).toHaveLength(0)
  expect(system.resolved.world).toEqual(world)
})

test('a live deep sea colour matches a rebuild and follows in the resolved body, before ready', async () => {
  const world = { ...newWorld('continents', 7), moons: 0 },
    next = { ...world, colors: { ocean: '#123456' } }
  // The worker never answers here, so every apply lands before ready; install does not touch colours.
  const system = build(world),
    fresh = build(next)
  const ocean = (s: typeof system) => (s.planet.material.uniforms.uOcean.value as THREE.Color).getHex()
  try {
    const built = ocean(system)
    expect(system.canApply(next)).toBe(true)
    system.apply(next)
    expect(ocean(system)).toBe(ocean(fresh))
    expect(ocean(system)).not.toBe(built)
    expect(system.resolved.body).toMatchObject({ palette: { ocean: '#123456' } })
    system.apply(world)
    expect(ocean(system)).toBe(built)
  } finally {
    await system.dispose()
    await fresh.dispose()
  }
})

test('live band, storm colours and contrast match a rebuild and follow in the resolved body, before ready', async () => {
  const colors = { band1: '#102030', band2: '#405060', band3: '#c0a080', band4: '#f0e0d0', storm: '#a03020' }
  for (const kind of ['giant', 'ice-giant', 'hot-giant'] as const) {
    const world = { ...newWorld(kind, 7), moons: 0 },
      next = { ...world, contrast: 1.3, colors }
    const system = build(world),
      fresh = build(next)
    // Every uniform the palette or contrast reaches: canonical bands, Oklab flow palette and the giant's haze.
    const look = (s: typeof system) => {
      const u = s.planet.material.uniforms
      return JSON.stringify([u.uGasPalette.value, u.uGasFlowLab?.value, u.uGasSettings.value, u.uAirScatter.value])
    }
    try {
      const built = look(system)
      expect(system.canApply(next)).toBe(true)
      system.apply(next)
      expect(look(system), kind).toBe(look(fresh))
      expect(look(system)).not.toBe(built)
      // The limb ring shares the surface's air uniforms.
      const limb = system.planet.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
      expect(limb.material.uniforms.uAirScatter).toBe(system.planet.material.uniforms.uAirScatter)
      expect(system.resolved.body).toMatchObject({ palette: Object.values(colors) })
      expect(system.resolved.body).toEqual(fresh.resolved.body)
      system.apply(world)
      expect(look(system)).toBe(built)
    } finally {
      await system.dispose()
      await fresh.dispose()
    }
  }
})

test.each(['giant', 'ice-giant', 'hot-giant'] as const)('%s air density updates the atmosphere and restores its default', async kind => {
  const world = { ...newWorld(kind, 7), moons: 0 }
  const system = build(world)
  const density = system.planet.material.uniforms.uAirDensity
  const limb = system.planet.getObjectByName('planet-atmosphere') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  try {
    expect(density.value).toBe(1.4)
    expect(limb.material.uniforms.uAirDensity).toBe(density)
    for (const airDensity of [0, 2.5]) {
      const next = { ...world, airDensity }
      const fresh = build(next)
      try {
        expect(system.canApply(next)).toBe(true)
        system.apply(next)
        expect(density.value).toBe(airDensity)
        expect(density.value).toBe(fresh.planet.material.uniforms.uAirDensity.value)
      } finally {
        await fresh.dispose()
      }
    }
    system.apply(world)
    expect(density.value).toBe(1.4)
  } finally {
    await system.dispose()
  }
})

test('live land colours set what a rebuild sets, and return to the built palette', async () => {
  const world = { ...newWorld('desert', 7), moons: 0 },
    next = { ...world, colors: { desert: '#ff0000', rock: '#00ff00', snow: '#0000ff', jungle: '#123456' } }
  const system = build(world),
    fresh = build(next)
  const land = (s: typeof system) => {
    const u = s.planet.material.uniforms
    return [...(u.uBiomePalette.value as THREE.Color[]), u.uSnow.value, u.uRock.value, u.uSand.value].map((c: THREE.Color) => c.toArray())
  }
  try {
    const built = land(system)
    system.apply(next)
    expect(land(system)).toEqual(land(fresh))
    expect(land(system)).not.toEqual(built)
    system.apply(world)
    expect(land(system)).toEqual(built)
  } finally {
    await system.dispose()
    await fresh.dispose()
  }
})

test('auroras follow one seeded axis and clock across the disc and limb, including live edits', async () => {
  const world = newWorld('continents', 7)
  const system = build(world)
  const u = system.planet.material.uniforms
  const limb = system.planet.getObjectByName('planet-atmosphere') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  const camera = new THREE.OrthographicCamera()
  const fresh = build({ ...world, aurora: 0.8 })
  const other = build({ ...world, seed: 8 })
  try {
    expect(u.uAurora.value).toBe(0)
    expect(limb.material.defines.PLANET_AURORA).toBe(1)
    for (const key of [
      'uMagneticPole',
      'uAuroraOval',
      'uAuroraArc',
      'uAuroraBase',
      'uAuroraTop',
      'uAuroraWidth',
      'uAuroraMotion',
      'uNightTime',
      'uSurfaceNoise',
      'uAurora',
      'uAirDensity',
      'uAirHeight',
    ]) {
      expect(limb.material.uniforms[key]).toBe(u[key])
    }
    const pole = u.uMagneticPole.value as THREE.Vector3
    expect(pole.length()).toBeCloseTo(1)
    expect(pole).toEqual(fresh.planet.material.uniforms.uMagneticPole.value)
    expect(pole).not.toEqual(other.planet.material.uniforms.uMagneticPole.value)
    system.apply({ ...world, aurora: 0.8 })
    expect(limb.material.uniforms.uAurora.value).toBe(0.8)
    expect(system.resolved.body).toEqual(fresh.resolved.body)
    const oval = u.uAuroraOval.value as THREE.Vector4
    const arc = u.uAuroraArc.value as THREE.Vector3
    system.update(camera, 12)
    const start = oval.clone(),
      sector = arc.clone()
    system.update(camera, 32)
    expect(oval.w).not.toBeCloseTo(start.w, 3)
    expect(new THREE.Vector3(oval.x, oval.y, oval.z).distanceTo(new THREE.Vector3(start.x, start.y, start.z))).toBeGreaterThan(0.01)
    expect(arc.distanceTo(sector)).toBeGreaterThan(0.1)
    expect(pole).toEqual(fresh.planet.material.uniforms.uMagneticPole.value)
    system.update(camera, 7212)
    expect(oval).toEqual(start)
    expect(arc).toEqual(sector)
    expect(limb.material.uniforms.uNightTime.value).toBe(12)
    system.apply(world)
    expect(u.uAurora.value).toBe(0)
  } finally {
    await Promise.all([system.dispose(), fresh.dispose(), other.dispose()])
  }
})

test('aurora controls round-trip, apply at the current clock and reset to the original curtains', async () => {
  const world = { ...newWorld('continents', 7), aurora: 1 }
  const blue = parseWorld({
    ...world,
    auroraSpread: 1.5,
    auroraWidth: 2.5,
    auroraMotion: 0,
    colors: { aurora: '#0000ff', auroraTop: '#00ff00' },
  })
  expect(worldFromParams(worldToParams(blue))).toEqual(blue)
  expect(worldFromJson(worldToJson(blue))).toEqual(blue)
  const live = build(world),
    fresh = build(blue)
  const camera = new THREE.OrthographicCamera()
  const u = live.planet.material.uniforms
  const settings = (system: typeof live) => {
    const { uAuroraOval, uAuroraArc, uAuroraBase, uAuroraTop, uAuroraWidth, uAuroraMotion } = system.planet.material.uniforms
    return [uAuroraOval, uAuroraArc, uAuroraBase, uAuroraTop, uAuroraWidth, uAuroraMotion].map(x => x.value.toArray?.() ?? x.value)
  }
  try {
    live.update(camera, 17)
    const original = settings(live)
    live.apply(blue)
    expect(live.resolved.body).toEqual(fresh.resolved.body)
    expect(u.uAuroraBase.value.toArray()).toEqual([0, 0, 1.25])
    expect(u.uAuroraTop.value.toArray()).toEqual([0, 0.38, 0])
    expect(u.uAuroraWidth.value).toBe(2.5)
    expect(settings(live)).toEqual(settings(fresh))
    fresh.update(camera, 125)
    expect(settings(live)).toEqual(settings(fresh))
    const wide = u.uAuroraOval.value.w
    live.apply({ ...blue, auroraSpread: 0.6 })
    expect(u.uAuroraOval.value.w).toBeLessThan(wide)
    live.apply(world)
    expect(settings(live)).toEqual(original)
  } finally {
    await Promise.all([live.dispose(), fresh.dispose()])
  }
})
