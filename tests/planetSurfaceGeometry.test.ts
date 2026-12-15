import assert from 'node:assert/strict'
import { test } from 'vitest'
import { SphereGeometry } from 'three'
import { getPlanetBody, surfaceOptions } from './fixtures.js'
import { acquireSurfaceGeometry } from '../src/surface/geometry.js'
import { createSurfaceView } from '../src/surface/view.js'

test('shared surface shapes retain the original buffers and separate visual radii', () => {
  const first = acquireSurfaceGeometry(1),
    second = acquireSurfaceGeometry(1),
    larger = acquireSurfaceGeometry(2),
    max = acquireSurfaceGeometry(1, true)
  const reference = new SphereGeometry(1, 128, 96)
  try {
    assert.strictEqual(first.geometry, second.geometry)
    assert.notStrictEqual(first.geometry, larger.geometry)
    assert.equal(max.geometry.parameters.radius, first.geometry.parameters.radius)
    assert.ok(max.geometry.index!.count > first.geometry.index!.count)
    for (const name of Object.keys(reference.attributes)) {
      assert.deepEqual(first.geometry.getAttribute(name).array, reference.getAttribute(name).array)
    }
    assert.deepEqual(first.geometry.index!.array, reference.index!.array)
    assert.equal(larger.geometry.parameters.radius, 2)
  } finally {
    first.release()
    second.release()
    larger.release()
    max.release()
    reference.dispose()
  }
})

test('cancelling a prepared surface preserves the active shape until its last owner leaves', () => {
  const shadows = { uniforms: {}, declarations: '', enabled: false }
  const active = createSurfaceView(1, getPlanetBody('wet'), shadows, surfaceOptions(getPlanetBody('wet')))
  const prepared = createSurfaceView(1, getPlanetBody('banded'), shadows, surfaceOptions(getPlanetBody('banded')))
  const geometry = active.mesh.geometry
  let disposed = 0
  geometry.addEventListener('dispose', () => disposed++)
  assert.strictEqual(prepared.mesh.geometry, geometry)
  prepared.dispose()
  prepared.dispose()
  assert.equal(disposed, 0)
  const returned = createSurfaceView(1, getPlanetBody('frozen'), shadows, surfaceOptions(getPlanetBody('frozen')))
  assert.strictEqual(returned.mesh.geometry, geometry)
  active.dispose()
  assert.equal(disposed, 0)
  returned.dispose()
  assert.equal(disposed, 1)
  const replacement = createSurfaceView(1, getPlanetBody('wet'), shadows, surfaceOptions(getPlanetBody('wet')))
  assert.notStrictEqual(replacement.mesh.geometry, geometry)
  replacement.dispose()
})
