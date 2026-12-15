import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Object3D, Vector3 } from 'three'
import {
  createBlueprint,
  createBlueprintPreview,
  newWorld,
  resolveWorld,
  sampleGrid,
  WORLD_KINDS,
  worldToParams,
  type WorldDescription,
} from '../src/index.js'
import { kindBody } from '../src/world.js'
import { createBandedRing, createMoon, createVicinityShadows, PLANET_MOON_SALT, PLANET_RING_SALT, seededRandom } from '../src/companions.js'
import { defaults, readSettings, settingsQuery } from '../lab/viewer/settings.js'
import { axisViewPose, GlobeMap } from '../lab/viewer/wizard/draw.js'
import {
  choose,
  countOf,
  countRange,
  firstWorld,
  optionsOf,
  readWizard,
  selected,
  stepsFor,
  withCount,
  wizardQuery,
} from '../lab/viewer/wizard/steps.js'
import { techFor, techParts } from '../lab/viewer/wizard/tech.js'

const solid = newWorld('continents', 7)
const withSeed = (world: WorldDescription, seed: number): WorldDescription => ({ ...world, seed })
const gas = newWorld('giant', 5)

/** What the renderer is asked to build: everything resolved, as comparable text. */
const rendered = (world: WorldDescription) => {
  const r = resolveWorld(world)
  return JSON.stringify([r.body, r.style, r.moons, r.moonSize, r.moonDistance, r.rings, r.axisTilt, r.sunDirection])
}

test('the blueprint is the same for the same world, and different for another seed', () => {
  const world = { ...newWorld('islands', 42), moons: 2 }
  const a = createBlueprint(world),
    b = createBlueprint(structuredClone(world))
  assert.equal(a.body, 'solid')
  assert.equal(b.body, 'solid')
  if (a.body !== 'solid' || b.body !== 'solid') return
  assert.deepEqual(a.height.data, b.height.data)
  assert.deepEqual(a.plates.owner, b.plates.owner)
  assert.deepEqual(a.drainage.rivers.points, b.drainage.rivers.points)
  assert.deepEqual(a.weather.wind.data, b.weather.wind.data)
  assert.deepEqual(a.moons, b.moons)
  const other = createBlueprint({ ...world, seed: 43 })
  assert.notDeepEqual(other.body === 'solid' && other.height.data, a.height.data)
})

test('the blueprint agrees with what the renderer resolves and builds', () => {
  const worlds: WorldDescription[] = [
    { ...solid, moons: 3, rings: [{ inner: 1.35, outer: 2.1, opacity: 0.7, color: '#c8b89a' }] },
    { ...gas, moons: 4 },
    newWorld('desert', 3),
  ]
  for (const world of worlds) {
    const blueprint = createBlueprint(world)
    const resolved = resolveWorld(world)
    assert.equal(blueprint.body, kindBody(world.kind))
    assert.equal(blueprint.moons.length, resolved.moons)
    assert.equal(blueprint.rings.length, resolved.rings.length)
    assert.equal(blueprint.axis.tilt, resolved.axisTilt)
    assert.equal(blueprint.axis.spinPhase, resolved.spinPhase)
    assert.deepEqual(blueprint.sun, resolved.sunDirection)
    if (blueprint.body === 'solid' && 'terrain' in resolved.body) {
      assert.equal(blueprint.seaLevel, resolved.body.terrain.sea)
      // The coastline sits where the height meets the sea: closer to it in place than one texel away
      // in any direction, so there is no offset or mirrored axis between the two.
      const coast = blueprint.coastline
      const misfit = (dx: number, dy: number) => {
        const errors: number[] = []
        for (let i = 0; i < coast.values.length; i += 7) {
          const lon = coast.points[i * 2] + (dx * Math.PI * 2) / blueprint.height.width,
            lat = coast.points[i * 2 + 1] + (dy * Math.PI) / blueprint.height.height
          errors.push(
            Math.abs(
              sampleGrid(blueprint.height, [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]) -
                blueprint.seaLevel,
            ),
          )
        }
        errors.sort((a, b) => a - b)
        return { median: errors[errors.length >> 1], mean: errors.reduce((a, b) => a + b, 0) / errors.length }
      }
      const here = misfit(0, 0)
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ])
        assert.ok(here.mean < misfit(dx, dy).mean * 0.6, `the coast fits better in place than shifted by ${dx},${dy} texels`)
    }
    // The renderer's own moons and ring, built with the streams the planet system uses.
    const radius = 10
    const shadows = createVicinityShadows()
    let ring: ReturnType<typeof createBandedRing> | undefined
    if (resolved.rings.length) ring = createBandedRing(radius, resolved.rings, seededRandom((world.seed ^ PLANET_RING_SALT) >>> 0), shadows)
    const random = seededRandom((world.seed ^ PLANET_MOON_SALT) >>> 0)
    let innerReach = 0
    for (let index = 0; index < resolved.moons; index++) {
      const moon = createMoon({
        planetRadius: radius,
        random,
        seed: world.seed,
        index,
        shadows,
        ringOuter: ring?.outer,
        size: resolved.moonSize,
        distance: resolved.moonDistance,
        innerReach,
      })
      innerReach = moon.orbitRadius + moon.radius
      const drawn = blueprint.moons[index]
      assert.ok(Math.abs(drawn.orbit - moon.orbitRadius / radius) < 1e-9, `moon ${index} orbit`)
      assert.ok(Math.abs(drawn.radius - moon.radius / radius) < 1e-9, `moon ${index} radius`)
      assert.equal(drawn.phase, moon.phase)
      assert.ok(Math.abs(drawn.speed - moon.speed) < 1e-12, `moon ${index} speed`)
    }
    if (ring) {
      assert.equal(Math.min(...blueprint.rings.map(r => r.inner)), ring.inner)
      assert.equal(Math.max(...blueprint.rings.map(r => r.outer)), ring.outer)
    }
  }
})

test('the wizard globe is turned exactly as the renderer turns the planet', () => {
  for (const world of [solid, gas, newWorld('ice', 11)]) {
    const r = resolveWorld(world)
    const planet = new Object3D()
    planet.rotation.order = 'ZXY'
    planet.rotation.set(r.axisTilt, r.spinPhase, r.axisLongitude)
    planet.updateMatrixWorld()
    const map = new GlobeMap(0, 0, 1).turn({
      axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase },
      sun: r.sunDirection,
    })
    for (const [lon, lat] of [
      [0, 0],
      [1.1, 0.4],
      [-2.5, -0.9],
      [3, 1.2],
    ]) {
      const direction = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon))
      const view = direction.clone().applyMatrix4(planet.matrixWorld)
      const [x, y, front] = map.screen([direction.x, direction.y, direction.z])
      assert.ok(Math.abs(x - view.x) < 1e-9 && Math.abs(-y - view.y) < 1e-9, `${world.kind} ${lon},${lat}`)
      assert.equal(front, view.z > 0)
    }
  }
})

test('the globe previews show the selected tilt as the angle of the pole from vertical', () => {
  for (const world of [solid, gas]) {
    for (const option of ['lower', 'default', 'higher']) {
      const r = resolveWorld(choose(world, 'tilt', option))
      const pose = axisViewPose({ axis: { tilt: r.axisTilt, longitude: r.axisLongitude, spinPhase: r.spinPhase }, sun: r.sunDirection })
      const [x, y] = new GlobeMap(0, 0, 1).turn(pose).screen([0, 1, 0])
      assert.ok(Math.abs(Math.atan2(x, -y) - r.axisTilt) < 1e-9)
    }
  }
})

test('solid and gas worlds get their own steps, ending with all layers and the reveal', () => {
  assert.deepEqual(
    stepsFor(solid).map(s => s.id),
    ['seed', 'plates', 'terrain', 'climate', 'water', 'light', 'air', 'weather', 'orbit', 'layers', 'reveal'],
  )
  assert.deepEqual(
    stepsFor(gas).map(s => s.id),
    ['seed', 'bands', 'flow', 'storms', 'light', 'orbit', 'layers', 'reveal'],
  )
  for (const kind of WORLD_KINDS) {
    const steps = stepsFor(newWorld(kind.id, 1))
    assert.deepEqual(
      steps.filter(step => step.choices.some(choice => choice.id === 'tilt')).map(step => step.id),
      ['light'],
    )
    for (const step of steps) assert.ok(step.choices.length <= 3, `${kind.id} ${step.id} has at most three choices`)
  }
})

test('every step before the reveal explains how it works, with named techniques', () => {
  for (const kind of ['continents', 'giant', 'star'] as const) {
    const world = newWorld(kind, 7)
    for (const step of stepsFor(world)) {
      const tech = techFor(step.id, kindBody(world.kind))
      if (step.id === 'reveal') {
        assert.equal(tech, undefined)
        continue
      }
      assert.ok(tech, `${kind} ${step.id}`)
      if (step.id === 'seed') assert.equal(tech.intro, undefined)
      else assert.ok(tech.intro && tech.intro.length > 20, `${kind} ${step.id}`)
      assert.ok(tech.techniques.length >= 3, `${kind} ${step.id}`)
      for (const [name, text] of tech.techniques) assert.ok(name && text.length > 40 && text.endsWith('.'), `${kind} ${step.id}: ${name}`)
      assert.equal(new Set(tech.techniques.map(([name]) => name)).size, tech.techniques.length)
      // Links are written `[label](https://…)`: each parses, and no bracket is left in the text shown.
      for (const text of [tech.intro ?? '', ...tech.techniques.map(([, note]) => note)])
        for (const part of techParts(text)) {
          if (typeof part === 'string') assert.doesNotMatch(part, /\]\(|\[[^\]]*\]$/, `${kind} ${step.id}: ${part}`)
          else assert.ok(part[0] && new URL(part[1]).protocol === 'https:', `${kind} ${step.id}: ${part[1]}`)
        }
    }
  }
})

test('how it works splits its text into plain runs and links', () => {
  assert.deepEqual(techParts('No links here.'), ['No links here.'])
  assert.deepEqual(techParts('See [value noise](https://example.org/a_(b)#c,_d), then fBm ([paper](https://example.org/e)).'), [
    'See ',
    ['value noise', 'https://example.org/a_(b)#c,_d'],
    ', then fBm (',
    ['paper', 'https://example.org/e'],
    ').',
  ])
})

test('every option of every choice changes what the renderer builds and survives the address', () => {
  for (const world of [solid, gas, newWorld('desert', 3), newWorld('star', 6)]) {
    for (const step of stepsFor(world)) {
      for (const choice of step.choices) {
        if ('count' in choice) {
          const { value } = countOf(world, choice.count)
          for (const by of [1, -1]) {
            const next = withCount(world, choice.count, value + by)
            assert.notEqual(rendered(next), rendered(world), `${world.kind}: ${choice.count} ${value + by} changes the world`)
            assert.equal(countOf(next, choice.count).value, value + by)
            assert.deepEqual(readWizard(`?${wizardQuery({ step: step.id, world: next })}`), { step: step.id, world: next })
          }
          continue
        }
        for (const option of optionsOf(world, choice)) {
          if (option.id === selected(world, choice.id)) continue
          const next = choose(world, choice.id, option.id)
          assert.notEqual(rendered(next), rendered(world), `${world.kind}: ${choice.id} = ${option.id} changes the world`)
          assert.equal(selected(next, choice.id), option.id, `${world.kind}: ${choice.id} = ${option.id} reads back`)
          // Choosing the selected option again is a no-op.
          assert.deepEqual(choose(next, choice.id, option.id), next)
          const step2 = kindBody(next.kind) === kindBody(world.kind) ? step.id : 'seed'
          assert.deepEqual(readWizard(`?${wizardQuery({ step: step2, world: next })}`), { step: step2, world: next })
        }
      }
    }
  }
})

test('a count step asks for a number: the seed’s own count stays a default world, others are clamped to the range', () => {
  const plates = countOf(solid, 'plates')
  assert.equal(plates.value, plates.seeded)
  assert.deepEqual(withCount(solid, 'plates', plates.seeded), solid)
  assert.equal(withCount(solid, 'plates', 9).plates, 9)
  // Back to the seed's count removes the override again.
  assert.deepEqual(withCount(withCount(solid, 'plates', 9), 'plates', plates.seeded), solid)
  const [min, max] = countRange('plates')
  assert.equal(withCount(solid, 'plates', min - 5).plates, min)
  assert.equal(withCount(solid, 'plates', max + 5).plates, max)
  assert.equal(withCount(solid, 'plates', 9.4).plates, 9)
  // A new seed keeps an explicit count and follows the seed otherwise.
  assert.equal(withSeed(withCount(solid, 'plates', 9), 8).plates, 9)
  assert.equal(countOf(withSeed(solid, 8), 'plates').value, countOf(withSeed(solid, 8), 'plates').seeded)
  const storms = countOf(gas, 'stormCount')
  assert.equal(withCount(gas, 'stormCount', storms.seeded + 1).stormCount, storms.seeded + 1)
  assert.equal(withCount(gas, 'stormCount', -3).stormCount, 0)
})

// Each test builds a few full blueprints (about 3 s each on a busy CI runner), so they stay split.
test('the preview has the blueprint’s plates and climate', () => {
  for (const world of [solid, newWorld('islands', 42)]) {
    const full = createBlueprint(world),
      preview = createBlueprintPreview(world)
    assert.ok(full.body === 'solid' && preview.body === 'solid' && 'preview' in preview)
    if (full.body !== 'solid' || preview.body !== 'solid') continue
    assert.deepEqual(preview.plates, full.plates)
    assert.deepEqual(preview.climate, full.climate)
    assert.equal(preview.seaLevel, full.seaLevel)
    assert.equal(preview.height.width * 2, full.height.width)
  }
  const gasPreview = createBlueprintPreview(gas)
  assert.deepEqual(
    gasPreview.body === 'gas' && gasPreview.brightness.data,
    (createBlueprint(gas) as { brightness: { data: Float32Array } }).brightness.data,
  )
})

const strip = (b: ReturnType<typeof createBlueprint>) => ({ ...b, timings: undefined })

test('a blueprint reused for a same-surface world equals a fresh one', () => {
  const base = createBlueprint(solid)
  for (const changed of [
    { ...choose(solid, 'moons', '3'), axisTilt: 40, sunAzimuth: -70 },
    // Weather alone keeps the surface and draws the storms and wind again.
    { ...solid, cloudCover: 0.8, storms: 2.2, weatherChange: 0 },
    { ...solid, windSpeed: 0, weatherChange: 2 },
  ]) {
    const reused = createBlueprint(changed, { reuse: base })
    assert.deepEqual(strip(reused), strip(createBlueprint(changed)))
  }
})

test('a blueprint offered for a different surface is ignored', () => {
  const other = withSeed(solid, 8)
  assert.deepEqual(strip(createBlueprint(other, { reuse: createBlueprint(solid) })), strip(createBlueprint(other)))
})

test('the front door: no world starts the wizard, a world opens the editor with the wizard’s final world', () => {
  // No world: the first kind, with the seed the front door picks (a random one unless given).
  assert.deepEqual(readWizard('', 7), { step: 'seed', world: firstWorld(7) })
  assert.deepEqual(firstWorld(7), solid)
  assert.equal(readWizard('')!.world.kind, 'continents')
  assert.notEqual(readWizard('')!.world.seed, readWizard('')!.world.seed)
  // No step offers the seed.
  for (const world of [solid, gas]) for (const step of stepsFor(world)) assert.ok(step.choices.every(choice => choice.id !== 'seed'))
  // A step the kind does not have starts at the beginning; a broken world starts over.
  assert.equal(readWizard('?wizard=terrain&kind=giant&seed=3')?.step, 'seed')
  assert.deepEqual(readWizard('?wizard=plates&kind=continents&seed=1&seaLevel=9', 7), { step: 'plates', world: firstWorld(7) })
  let world = solid
  world = choose(world, 'land', 'higher')
  world = choose(world, 'moons', '3')
  world = choose(world, 'rings', '2')
  world = choose(world, 'tilt', 'higher')
  world = choose(world, 'liquid', 'tar')
  const editor = `?${settingsQuery({ ...defaults(), world })}`
  assert.equal(readWizard(editor), undefined)
  assert.deepEqual(readSettings(editor).world, world)
  assert.equal(readWizard(`?${settingsQuery(defaults())}`), undefined)
  // The wizard's address holds the same world parameters as the editor's.
  const wizard = wizardQuery({ step: 'reveal', world })
  for (const [key, value] of worldToParams(world)) assert.equal(wizard.get(key), value)
})
