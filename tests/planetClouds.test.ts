import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as THREE from 'three'
import { getPlanetBody, surfaceOptions, setVisualQualityTier } from './fixtures.js'
import { cloudSeedOffset, skyMotion } from '../src/surface/clouds.js'
import { createSurfaceView } from '../src/surface/view.js'
import { CYCLE_SECONDS, createWeatherSim, detailFlow, weatherStorms, zonalDrift } from '../src/surface/weatherSim.js'
import { testRenderer } from './renderer.js'
import { DAY_SECONDS } from '../src/resolve.js'

test('wind relative to the ground changes direction with latitude and stays small compared with spin', () => {
  // 1991–2020 NOAA 850 hPa means, averaged over both hemispheres (internals/cloud-circulation.md).
  const samples = [
    [0, -3.44],
    [15, -4.18],
    [25, -1.26],
    [30, 1.65],
    [50, 8.59],
    [60, 5.86],
    [72.5, -0.89],
  ]
  for (const [degrees, expected] of samples) {
    const latitude = (degrees * Math.PI) / 180
    const rate = zonalDrift(Math.sin(latitude))
    assert.equal(rate, zonalDrift(-Math.sin(latitude)))
    const dailyAngle = (rate * DAY_SECONDS) / CYCLE_SECONDS
    const speed = (dailyAngle * 6371000 * Math.cos(latitude)) / (9 * 86400)
    assert.ok(Math.abs(speed - expected) < 0.7, `${degrees}°: ${speed} m/s`)
    assert.equal(Math.sign(speed), Math.sign(expected))
    assert.ok(Math.abs(dailyAngle) < 0.3 * 2 * Math.PI)
  }
})

// Record the actual first snapshot bound for a draw, before the next one overwrites its uniforms.
function weather(windSpeed: number, evolution: number) {
  const renderer = testRenderer()
  const sim = createWeatherSim({
    seed: 42,
    coverage: 0.6,
    storminess: 1,
    windSpeed,
    evolution,
    cloudSeed: new THREE.Vector3(),
    noise: new THREE.Texture(),
  })
  function frame(time: number) {
    sim.setTime(time)
    let snapshot: { drift: number[]; growth: number[] } | undefined
    renderer.render = scene => {
      const u = (scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms
      if (snapshot || !u.uPhaseA) return
      snapshot = {
        drift: [u.uPhaseA.value.w, u.uPhaseB.value.w, ...u.uWeights.value.toArray(), ...sim.uniforms.uDetailA.value.toArray()],
        growth: [
          ...u.uWarp.value.toArray(),
          ...u.uSpellA.value.toArray(),
          u.uStormSwing.value,
          sim.uniforms.uCloudSwing.value,
          ...u.uStormLife.value.map((storm: THREE.Vector4) => storm.x),
        ],
      }
    }
    sim.render(renderer)
    assert.ok(snapshot)
    return snapshot
  }
  return { sim, frame }
}

test('wind and evolution run independently, including at zero', () => {
  const sample = (wind: number, life: number, time: number) => {
    const { sim, frame } = weather(wind, life)
    try {
      return frame(time)
    } finally {
      sim.dispose()
    }
  }
  const start = sample(1, 1, 0),
    normal = sample(1, 1, 120)
  assert.notDeepEqual(normal.drift, start.drift)
  assert.notDeepEqual(normal.growth, start.growth)
  assert.deepEqual(sample(2, 0, 60), { drift: normal.drift, growth: start.growth })
  assert.deepEqual(sample(0, 2, 60), { drift: start.drift, growth: normal.growth })
  assert.deepEqual(sample(0, 0, 4500), start)
  assert.ok(weatherStorms(42, 0.6, 0).centres.every(c => c[3] === 0))
})

test('a newborn storm starts without a wake even with the two clocks far apart', () => {
  const seed = 42
  const phases = [0, 900] as const
  const before = weatherStorms(seed, 0.6, 1, 0, 450, phases)
  const later = weatherStorms(seed, 0.6, 1, 0, 510, phases)
  assert.deepEqual(before.life, later.life)
  assert.notDeepEqual(before.centres, later.centres)
  // With the wind paused the centre changes only at the next generation.
  const at = (t: number) => weatherStorms(seed, 0.6, 1, t, 450, phases)
  let lo = 0,
    hi = 600
  assert.notEqual(at(hi).centres[0][0], before.centres[0][0])
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    if (at(mid).centres[0][0] === before.centres[0][0]) lo = mid
    else hi = mid
  }
  for (const turn of at(hi).carry[0]) assert.ok(Math.hypot(...turn) < 1e-6)
})

test('a live speed edit keeps the sky in place and changes only subsequent motion', () => {
  const { sim, frame } = weather(1, 1)
  try {
    const before = frame(3600)
    sim.restyle(0.6, 1, 2, 0)
    assert.deepEqual(frame(3600), before)
    const later = frame(3660)
    assert.deepEqual(later.growth, before.growth)
    assert.notDeepEqual(later.drift, before.drift)
    sim.restyle(0.6, 1, 0, 0)
    assert.deepEqual(frame(3900), later)
  } finally {
    sim.dispose()
  }
})

test('a moving edge keeps its texture over ten seconds of normal playback', () => {
  // At 3x speed, compare the same parcel of air 30 clock seconds later.
  // Independent octaves correlate only when their noise offsets still match.
  for (let t = -360; t <= 360; t++) {
    const start = detailFlow(t),
      end = detailFlow(t + 30)
    let retained = 0
    for (const key of ['a', 'b'] as const) {
      const [age, offset, weight] = start[key]
      const [nextAge, nextOffset, nextWeight] = end[key]
      if (offset !== nextOffset) continue
      assert.ok(Math.abs(nextAge - age - 30 / CYCLE_SECONDS) < 1e-10)
      retained += weight * nextWeight
    }
    assert.ok(retained > 0.9, `Only ${retained} of cloud detail retained at ${t}s`)
  }
})

test('detail traces reset only when invisible and preserve contrast across clock wraps', () => {
  let resets = 0
  for (let t = -360; t <= 360; t++) {
    const before = detailFlow(t - 0.001),
      after = detailFlow(t + 0.001)
    for (const key of ['a', 'b'] as const) {
      const [, offset, weight] = before[key]
      const [, nextOffset, nextWeight] = after[key]
      if (offset !== nextOffset) {
        resets++
        assert.ok(weight < 1e-7 && nextWeight < 1e-7)
      }
    }
    assert.ok(Math.abs(after.a[2] ** 2 + after.b[2] ** 2 - 1) < 1e-10)
  }
  assert.ok(resets >= 2)
})

test('dust and legacy sky motion repeat deterministically and cross the clock wrap continuously', () => {
  const start = skyMotion(12345),
    later = skyMotion(12360)
  const angularTravel = Math.acos(start.drift[0] * later.drift[0] + start.drift[1] * later.drift[1])
  assert.ok(angularTravel > 0.03, 'Dust should move several pixels in 15 seconds on a 400px-radius disc')
  assert.deepEqual(skyMotion(12345), start)
  const before = skyMotion(7200 - 0.001),
    after = skyMotion(7200 + 0.001)
  for (const key of ['drift', 'evolution'] as const) {
    before[key].forEach((value, index) => assert.ok(Math.abs(value - after[key][index]) < 0.00001))
  }
  assert.deepEqual(cloudSeedOffset(42), cloudSeedOffset(42))
  assert.notDeepEqual(cloudSeedOffset(42), cloudSeedOffset(43))
})

test('quality changes preserve Wet world geography and weather in one opaque surface draw', () => {
  const body = getPlanetBody('wet'),
    saved = JSON.stringify(body)
  const snapshots = []
  try {
    for (const tier of ['low', 'medium', 'high'] as const) {
      setVisualQualityTier(tier)
      const view = createSurfaceView(1, body, { uniforms: {}, declarations: '', enabled: false }, surfaceOptions(body))
      try {
        // The only child is the atmosphere's limb shell, which shades only rays that miss the disc.
        assert.deepEqual(
          view.mesh.children.map(child => child.name),
          ['planet-atmosphere'],
          'Weather must not add a second sphere or transparent pass',
        )
        assert.equal(((view.mesh.children[0] as THREE.Mesh).material as THREE.Material).side, THREE.BackSide)
        assert.equal(view.mesh.material.transparent, false)
        assert.equal(view.mesh.material.defines.PLANET_DETAIL_LAYERS, { low: 1, medium: 2, high: 3 }[tier])
        assert.equal('PLANET_CRAGS' in view.mesh.material.defines, tier !== 'low')
        assert.equal('PLANET_BILLOWS' in view.mesh.material.defines, tier !== 'low')
        view.update(new THREE.Vector3(0, 0, 1), new THREE.OrthographicCamera(), 12345)
        const uniforms = view.mesh.material.uniforms
        assert.ok(!('uHaze' in uniforms))
        snapshots.push({
          sea: uniforms.uSea.value,
          sampling: uniforms.uCanonicalCubic.value,
          seed: uniforms.uCloudSeed.value.toArray(),
          detailA: uniforms.uDetailA.value.toArray(),
          detailB: uniforms.uDetailB.value.toArray(),
          evolution: uniforms.uCloudEvolution.value.toArray(),
          weatherFaces: (uniforms.uWeatherA.value as THREE.Texture).image,
        })
      } finally {
        view.dispose()
      }
    }
  } finally {
    setVisualQualityTier('high')
  }
  assert.deepEqual(snapshots[0], snapshots[1])
  assert.deepEqual(snapshots[1], snapshots[2])
  assert.equal(JSON.stringify(body), saved)
})
