import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as THREE from 'three'
import { getPlanetBody, surfaceOptions, setVisualQualityTier } from './fixtures.js'
import { cloudMotion, cloudSeedOffset } from '../src/surface/clouds.js'
import { createSurfaceView } from '../src/surface/view.js'

test('cloud weather visibly drifts, repeats deterministically and crosses its clock wrap continuously', () => {
  const start = cloudMotion(12345),
    later = cloudMotion(12360)
  const angularTravel = Math.acos(start.drift[0] * later.drift[0] + start.drift[1] * later.drift[1])
  assert.ok(angularTravel > 0.03, 'Weather should move several pixels in 15 seconds on a 400px-radius disc')
  assert.deepEqual(cloudMotion(12345), start)
  const before = cloudMotion(7200 - 0.001),
    after = cloudMotion(7200 + 0.001)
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
    for (const tier of ['low', 'medium', 'high', 'max'] as const) {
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
        assert.equal(view.mesh.material.defines.PLANET_DETAIL_LAYERS, { low: 1, medium: 2, high: 3, max: 5 }[tier])
        assert.equal('PLANET_MAX' in view.mesh.material.defines, tier === 'max')
        const limb = view.limb as THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
        assert.equal('PLANET_MAX' in limb.material.defines, tier === 'max')
        assert.equal('PLANET_CRAGS' in view.mesh.material.defines, tier !== 'low')
        assert.equal('PLANET_BILLOWS' in view.mesh.material.defines, tier !== 'low')
        view.update(new THREE.Vector3(0, 0, 1), new THREE.OrthographicCamera(), 12345)
        const uniforms = view.mesh.material.uniforms
        assert.ok(!('uHaze' in uniforms))
        snapshots.push({
          sea: uniforms.uSea.value,
          sampling: uniforms.uCanonicalCubic.value,
          seed: uniforms.uCloudSeed.value.toArray(),
          drift: uniforms.uCloudDrift.value.toArray(),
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
  for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0])
  assert.equal(JSON.stringify(body), saved)
})
