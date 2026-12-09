import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as THREE from 'three'
import { moonLayout, PLANET_MOON_SALT, seededRandom } from '../src/companions.js'
import { isGasBody } from '../src/generator/body.js'
import {
  COLOR_FIELDS,
  createBlueprint,
  createPlanetSystem,
  newWorld,
  NUMBER_FIELDS,
  parseWorld,
  resolveWorld,
  WORLD_KINDS,
  WorldError,
  worldFromJson,
  worldFromParams,
  worldToJson,
  worldToParams,
  type WorldDescription,
} from '../src/index.js'

const world = (extra: Record<string, unknown>, kind = 'continents') => parseWorld({ ...newWorld(kind as never, 7), ...extra })

test('a world round-trips through JSON and the address bar, with defaults omitted', () => {
  const full = parseWorld({
    format: 'planetory-world',
    version: 1,
    kind: 'islands',
    style: 'stormy',
    seed: 4242,
    seaLevel: 0.6,
    cloudCover: 0.35,
    lava: 0.4,
    moons: 3,
    moonSize: 1.4,
    sunAzimuth: 120,
    liquid: 'tar',
    rings: [
      { inner: 1.3, outer: 1.9, opacity: 0.7, color: '#C8B89A' },
      { inner: 2.1, outer: 2.4, opacity: 0.35, color: '#8899aa' },
    ],
    colors: { ocean: '#13677e', clouds: '#fff4e0', sun: '#ffe0c0' },
  })
  assert.deepEqual(worldFromJson(worldToJson(full)), full)
  assert.deepEqual(worldFromParams(worldToParams(full)), full)
  assert.equal(full.rings![0].color, '#c8b89a')
  // Only what was set comes out: the first style and absent fields are not written.
  assert.deepEqual(JSON.parse(worldToJson(newWorld('islands', 3, 'sunny'))), {
    format: 'planetory-world',
    version: 1,
    kind: 'islands',
    seed: 3,
  })
  assert.equal(worldToParams(newWorld('giant', 9)).toString(), 'kind=giant&seed=9')
})

test('imports name the field at fault', () => {
  const bad: [string, RegExp][] = [
    ['not json', /not valid JSON/],
    ['[]', /JSON object/],
    ['{"format":"other","version":1,"kind":"ice","seed":1}', /format must be "planetory-world"/],
    ['{"format":"planetory-world","version":2,"kind":"ice","seed":1}', /version 2 is not supported/],
    ['{"format":"planetory-world","version":1,"kind":"lava","seed":1}', /kind must be one of continents/],
    ['{"format":"planetory-world","version":1,"kind":"ice","seed":-1}', /seed must be a whole number/],
    ['{"format":"planetory-world","version":1,"kind":"ice","seed":1,"name":"x"}', /Unknown field "name"/],
    [
      '{"format":"planetory-world","version":1,"kind":"ice","seed":1,"seaLevel":3}',
      /seaLevel must be a number from 0.05 to 0.75 \(got 3\)/,
    ],
    ['{"format":"planetory-world","version":1,"kind":"giant","seed":1,"seaLevel":0.3}', /seaLevel does not apply to banded giant worlds/],
    ['{"format":"planetory-world","version":1,"kind":"ice","seed":1,"moons":2.5}', /moons must be a whole number/],
    [
      '{"format":"planetory-world","version":1,"kind":"ice","seed":1,"colors":{"ocean":"blue"}}',
      /colors.ocean must be a colour like "#3a6b8c"/,
    ],
    ['{"format":"planetory-world","version":1,"kind":"ice","seed":1,"colors":{"band1":"#ffffff"}}', /colors.band1 does not apply/],
    [
      '{"format":"planetory-world","version":1,"kind":"ice","seed":1,"rings":[{"inner":2,"outer":1.5,"opacity":1,"color":"#ffffff"}]}',
      /rings\[0\].outer must be larger/,
    ],
    ['{"format":"planetory-world","version":1,"kind":"ice","seed":1,"style":"lush"}', /style must be one of glacier for ice/],
  ]
  for (const [text, message] of bad) {
    assert.throws(
      () => worldFromJson(text),
      (error: unknown) => error instanceof WorldError && message.test(error.message),
      text,
    )
  }
  assert.throws(() => worldFromParams(new URLSearchParams('kind=ice&seed=1&rings=1:2:x:ffffff')), WorldError)
})

test('plate and storm counts come from the seed unless the world sets one', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const continents = resolveWorld(newWorld('continents', seed)).defaults.plates
    const islands = resolveWorld(newWorld('islands', seed)).defaults.plates
    assert.ok(continents >= 11 && continents <= 17, `continents ${seed}: ${continents}`)
    assert.ok(islands >= 18 && islands <= 24, `islands ${seed}: ${islands}`)
  }
  // Setting the seed's own count builds the same body as leaving it out; another count builds another.
  const plain = newWorld('continents', 7)
  const seeded = resolveWorld(plain).defaults.plates
  const height = (world: WorldDescription) => {
    const blueprint = createBlueprint(world)
    assert.equal(blueprint.body, 'solid')
    return blueprint.body === 'solid' ? blueprint.height.data : undefined
  }
  assert.deepEqual(height(parseWorld({ ...plain, plates: seeded })), height(plain))
  assert.notDeepEqual(height(parseWorld({ ...plain, plates: 6 })), height(plain))

  // Storms: the seed places them; a count keeps the seed's storms in order and adds or drops from the end.
  const giant = newWorld('giant', 5)
  const storms = (count?: number) => {
    const body = resolveWorld(count === undefined ? giant : parseWorld({ ...giant, stormCount: count })).body
    assert.ok(isGasBody(body))
    return body.storms
  }
  const own = storms()
  assert.equal(resolveWorld(giant).defaults.stormCount, own.length)
  assert.deepEqual(storms(own.length), own)
  assert.equal(storms(0).length, 0)
  assert.equal(storms(10).length, 10)
  assert.deepEqual(storms(10).slice(0, own.length), own)
  assert.deepEqual(storms(2), own.slice(0, 2))

  for (const counted of [parseWorld({ ...plain, plates: 9 }), parseWorld({ ...giant, stormCount: 2 })]) {
    assert.deepEqual(worldFromJson(worldToJson(counted)), counted)
    assert.deepEqual(worldFromParams(worldToParams(counted)), counted)
  }
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ ...plain, plates: 3 }, /plates must be a whole number from 4 to 32 \(got 3\)/],
    [{ ...plain, plates: 33 }, /plates must be a whole number from 4 to 32/],
    [{ ...plain, plates: 9.5 }, /plates must be a whole number/],
    [{ ...giant, plates: 9 }, /plates does not apply to banded giant worlds/],
    [{ ...giant, stormCount: 11 }, /stormCount must be a whole number from 0 to 10/],
    [{ ...plain, stormCount: 2 }, /stormCount does not apply to continents worlds/],
  ]
  for (const [input, message] of bad)
    assert.throws(
      () => parseWorld(input),
      (error: unknown) => error instanceof WorldError && message.test(error.message),
      JSON.stringify(input),
    )
})

test('every kind and starting style resolves to a body of its kind, deterministically by seed', () => {
  for (const kind of WORLD_KINDS)
    for (const style of kind.styles) {
      const description = newWorld(kind.id, 11, style.id)
      const a = resolveWorld(description),
        b = resolveWorld(structuredClone(description))
      assert.equal(isGasBody(a.body), kind.body === 'gas', `${kind.id}/${style.id}`)
      assert.deepEqual(a.body, b.body)
      assert.notDeepEqual(resolveWorld({ ...description, seed: 12 }).body, a.body)
      for (const field of NUMBER_FIELDS)
        if (field.applies === kind.body || field.applies === 'any') assert.ok(Number.isFinite(a.defaults[field.key]))
    }
})

test('every default value is a valid override, so a reset never fails to import', () => {
  for (const kind of WORLD_KINDS)
    for (const style of kind.styles) {
      const resolved = resolveWorld(newWorld(kind.id, 5, style.id))
      const numbers = Object.fromEntries(
        NUMBER_FIELDS.filter(f => f.applies === kind.body || f.applies === 'any').map(f => [
          f.key,
          Math.min(f.max, Math.max(f.min, resolved.defaults[f.key])),
        ]),
      )
      const colors = Object.fromEntries(
        COLOR_FIELDS.filter(f => f.applies === kind.body || f.applies === 'any').map(f => [f.key, resolved.defaults.colors[f.key]]),
      )
      assert.doesNotThrow(() => parseWorld({ ...newWorld(kind.id, 5, style.id), ...numbers, colors }), `${kind.id}/${style.id}`)
    }
})

test('generator colours reach the body palette; shader colours reach the style', () => {
  const plain = resolveWorld(newWorld('continents', 7))
  const painted = resolveWorld(world({ colors: { forest: '#ff0000', snow: '#00ff00', lava: '#0000ff', clouds: '#ff8800' } }))
  assert.ok(!isGasBody(painted.body) && !isGasBody(plain.body))
  if (isGasBody(painted.body) || isGasBody(plain.body)) return
  assert.equal(painted.body.palette.forest, '#ff0000')
  assert.equal(painted.body.palette.snow, '#00ff00')
  assert.equal(painted.body.palette.grass, plain.body.palette.grass)
  assert.deepEqual(painted.style.colours?.lava, [0, 0, 1])
  assert.ok(painted.style.look.cloudTint[0] > painted.style.look.cloudTint[2])
  const giant = resolveWorld(world({ colors: { band2: '#123456' } }, 'giant'))
  assert.ok(isGasBody(giant.body) && giant.body.palette[1] === '#123456')
  const sea = resolveWorld(world({ seaLevel: 0.7 }))
  assert.ok(!isGasBody(sea.body) && sea.body.terrain.sea === 0.7)
})

function stubRenderer() {
  return { extensions: { has: () => false }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer
}
const ringBands = (texture: THREE.DataTexture) => {
  const data = texture.image.data as Uint8Array
  let runs = 0,
    inside = false
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0 && !inside) runs++
    inside = data[i] > 0
  }
  return runs
}

test('moon and ring counts build that many objects, and live edits rebuild them in place', async () => {
  const description: WorldDescription = world({
    moons: 3,
    rings: [
      { inner: 1.3, outer: 1.8, opacity: 0.8, color: '#c8b89a' },
      { inner: 2.2, outer: 2.6, opacity: 0.5, color: '#a0a0a0' },
    ],
  })
  const system = createPlanetSystem(stubRenderer(), description, { quality: 'low', sky: false })
  system.ready.catch(() => {})
  try {
    assert.equal(system.moons.length, 3)
    assert.ok(system.ring)
    assert.equal(ringBands((system.ring.material as THREE.MeshStandardMaterial).map as THREE.DataTexture), 2)
    const meshes = () => {
      let count = 0
      system.scene.traverse(o => {
        let owner: THREE.Object3D | null = o
        while (owner && owner !== system.planet) owner = owner.parent
        if (o instanceof THREE.Mesh && !owner) count++
      })
      return count
    }
    assert.equal(meshes(), 4)
    const bare = { ...description, moons: 0, rings: undefined }
    assert.ok(system.canApply(bare))
    system.apply(bare)
    assert.equal(system.moons.length, 0)
    assert.equal(system.ring, undefined)
    assert.equal(meshes(), 0)
    system.apply({ ...description, moons: 1, rings: [description.rings![0]] })
    assert.equal(system.moons.length, 1)
    const ring = system.ring as THREE.Mesh | undefined
    assert.equal(ringBands((ring!.material as THREE.MeshStandardMaterial).map as THREE.DataTexture), 1)
    // A larger size makes larger moons from the same seed.
    const small = system.moons[0].geometry as THREE.SphereGeometry
    system.apply({ ...description, moons: 1, moonSize: 2 })
    assert.ok(Math.abs((system.moons[0].geometry as THREE.SphereGeometry).parameters.radius - 2 * small.parameters.radius) < 1e-9)
  } finally {
    await system.dispose()
  }
})

test('moons keep clear of the planet, the ring and each other at every size and distance, and far moons are slow', () => {
  const layouts = (seed: number, size: number, distance: number, ringOuter?: number) => {
    const random = seededRandom((seed ^ PLANET_MOON_SALT) >>> 0)
    let innerReach = 0
    return Array.from({ length: 4 }, (_, index) => {
      const moon = moonLayout({ planetRadius: 1, random, index, size, distance, ringOuter, innerReach })
      innerReach = moon.orbitRadius + moon.radius
      return moon
    })
  }
  for (let seed = 1; seed <= 40; seed++) {
    for (const size of [0.25, 1, 4])
      for (const distance of [0.5, 1, 3])
        for (const ringOuter of [undefined, 4.5]) {
          let reach = Math.max(1, ringOuter ?? 0)
          let speed = Infinity
          for (const moon of layouts(seed, size, distance, ringOuter)) {
            assert.ok(moon.orbitRadius - moon.radius > reach + 0.1, `seed ${seed} size ${size} distance ${distance}`)
            assert.ok(moon.speed < speed, 'an outer moon orbits more slowly')
            reach = moon.orbitRadius + moon.radius
            speed = moon.speed
          }
        }
    // The seeded orbits sit a few planet radii out, and the distance multiplies them.
    const [near, far] = [layouts(seed, 1, 1), layouts(seed, 1, 2)]
    assert.ok(near[0].orbitRadius >= 2.6 && near[3].orbitRadius <= 7.6)
    near.forEach((moon, index) => assert.ok(Math.abs(far[index].orbitRadius - 2 * moon.orbitRadius) < 1e-9))
  }
})

test('shadows follow the system when the host moves, turns or scales it', async () => {
  const system = createPlanetSystem(stubRenderer(), world({ moons: 4 }), { quality: 'low', sky: false })
  system.ready.catch(() => {})
  try {
    const camera = new THREE.PerspectiveCamera()
    const uniforms = (system.planet.material as THREE.ShaderMaterial).uniforms
    const moons = () => (uniforms.uMoons.value as THREE.Vector4[]).flatMap(moon => moon.toArray())
    system.update(camera, 5)
    const before = moons(),
      sun = uniforms.uSunDirection.value.clone() as THREE.Vector3
    // Every moon casts a shadow, from outside the planet.
    for (let index = 0; index < 4; index++) {
      assert.ok(before[index * 4 + 3] > 0)
      assert.ok(Math.hypot(...before.slice(index * 4, index * 4 + 3)) > system.radius)
    }
    const parent = new THREE.Group()
    parent.position.set(300, -40, 12)
    parent.add(system.scene)
    system.scene.scale.setScalar(0.25)
    system.update(camera, 5)
    // Shadows are solved in the system's own frame, so moving and scaling it changes nothing.
    for (const [index, value] of moons().entries()) assert.ok(Math.abs(value - before[index]) < 1e-4)
    assert.ok(uniforms.uSunDirection.value.distanceTo(sun) < 1e-6)
    assert.equal(uniforms.uPlanetRadius.value, system.radius)
    // The sun stays where it is in the world when the system turns.
    system.scene.rotation.y = Math.PI / 2
    system.update(camera, 5)
    assert.ok(uniforms.uSunWorld.value.distanceTo(sun) < 1e-6)
    assert.ok(uniforms.uSunDirection.value.distanceTo(sun.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)) < 1e-6)
  } finally {
    await system.dispose()
  }
})

test('the system brings no lights into the scene it is added to', async () => {
  const system = createPlanetSystem(stubRenderer(), world({ moons: 1 }), { quality: 'low', sky: false })
  system.ready.catch(() => {})
  try {
    system.scene.traverse(object => assert.ok(!(object instanceof THREE.Light)))
  } finally {
    await system.dispose()
  }
})

test("shader colour edits reach uniforms in place, and an untouched world keeps the shader's own colours", async () => {
  const system = createPlanetSystem(stubRenderer(), world({}), { quality: 'low', sky: false })
  system.ready.catch(() => {})
  try {
    const uniforms = (system.planet.material as THREE.ShaderMaterial).uniforms
    const own = () =>
      ['uLavaColour', 'uTarDeep', 'uTarShore', 'uShelfColour', 'uShallowColour', 'uCityDim', 'uCityBright', 'uSunTint'].map(name =>
        uniforms[name].value.toArray(),
      )
    const untouched = own()
    assert.deepEqual(untouched[1], [0.01, 0.009, 0.008])
    assert.deepEqual(untouched[6], [1, 0.86, 0.62])
    const next = world({ colors: { lava: '#00ff00', cities: '#0000ff', sun: '#ff0000' }, lava: 0.8 })
    assert.ok(system.canApply(next))
    system.apply(next)
    assert.ok(uniforms.uLavaColour.value.y > 0.9)
    assert.ok(uniforms.uCityDim.value.z > 0.9)
    assert.ok(uniforms.uSunTint.value.x > 0.9 && uniforms.uSunTint.value.y < 0.01)
    assert.equal(uniforms.uLava.value, 0.8)
    // Dropping every override puts the shader's own colours back exactly.
    assert.ok(system.canApply(world({})))
    system.apply(world({}))
    assert.deepEqual(own(), untouched)
  } finally {
    await system.dispose()
  }
})

test('the host can supply its own sun, and every option has a default', async () => {
  const sun = new THREE.Vector3(0, 0, -2)
  const system = createPlanetSystem(stubRenderer(), world({}), { sun, sky: false })
  system.ready.catch(() => {})
  try {
    const camera = new THREE.PerspectiveCamera()
    const uniforms = (system.planet.material as THREE.ShaderMaterial).uniforms
    system.update(camera, 0)
    assert.deepEqual(uniforms.uSunWorld.value.toArray(), [0, 0, -1])
    sun.set(3, 0, 0)
    system.update(camera, 0)
    assert.deepEqual(uniforms.uSunWorld.value.toArray(), [1, 0, 0])
    // A perspective camera is a place, in planet radii in the planet's frame.
    camera.position.set(0, 0, system.radius * 3)
    system.update(camera, 0)
    assert.equal(uniforms.uViewer.value.w, 1)
    assert.ok(Math.abs(uniforms.uViewer.value.length() - Math.hypot(3, 1)) < 1e-4)
    // An orthographic camera is a direction.
    system.update(new THREE.OrthographicCamera(), 0)
    assert.equal(uniforms.uViewer.value.w, 0)
    assert.equal(await system.dispose(), undefined)
    assert.equal(system.dispose(), system.dispose())
  } finally {
    await system.dispose()
  }
})

test('a hand-written world needs only a kind and a seed; a saved one must be a format this reader knows', () => {
  const plain = parseWorld({ kind: 'giant', seed: 19, bands: 12 })
  assert.deepEqual(plain, { format: 'planetory-world', version: 1, kind: 'giant', seed: 19, bands: 12 })
  assert.deepEqual(parseWorld(JSON.parse(worldToJson({ kind: 'giant', seed: 19, bands: 12 }))), plain)
  assert.deepEqual(newWorld('giant', 19), parseWorld({ kind: 'giant', seed: 19 }))
  assert.throws(() => parseWorld({ kind: 'giant', seed: 19, version: 2 }), WorldError)
  assert.throws(() => parseWorld({ kind: 'giant', seed: 19, format: 'other' }), WorldError)
  assert.throws(() => parseWorld({ kind: 'giant' }), WorldError)
})
