import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as THREE from 'three'
import { createStarSky } from '../src/sky.js'

/** Drawn stars inside the view, by index, in normalized device coordinates. */
function seen(sky: ReturnType<typeof createStarSky>, camera: THREE.Camera) {
  const points = sky.object.children[0] as THREE.Points,
    positions = points.geometry.getAttribute('position'),
    stars = new Map<number, THREE.Vector3>()
  for (let i = 0; i < points.geometry.drawRange.count; i++) {
    const at = new THREE.Vector3().fromBufferAttribute(positions, i).applyMatrix4(points.matrixWorld).project(camera)
    if (Math.max(Math.abs(at.x), Math.abs(at.y), Math.abs(at.z)) <= 1) stars.set(i, at)
  }
  return stars
}

test('an orthographic camera sees stars that stay put in the world: a turn sweeps them, a move or zoom does not', () => {
  const sky = createStarSky(7),
    camera = new THREE.OrthographicCamera(-16, 16, 10, -10, 1, 4000)
  camera.position.set(300, -200, 900)
  camera.quaternion.setFromEuler(new THREE.Euler(0.7, -2.1, 0.4))
  const look = (width = 1600, height = 1000) => {
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
    sky.update(camera, width, height)
    return seen(sky, camera)
  }
  const before = look()
  // 0.00125 stars per pixel at the centre, a little denser toward the corners.
  assert.ok(before.size > 1900 && before.size < 2800, `${before.size} stars in view`)
  // Behind every body, and only the half of the sky ahead of the camera.
  for (const at of before.values()) assert.ok(at.z > 0.9)
  const centre = [...before].reduce((a, b) => (Math.hypot(b[1].x, b[1].y) < Math.hypot(a[1].x, a[1].y) ? b : a))

  camera.position.set(-50, 40, 10)
  camera.zoom = 3
  const moved = look()
  assert.equal(moved.size, before.size)
  for (const [index, at] of before) assert.ok(moved.get(index)!.distanceTo(at) < 1e-3)

  // Looking further left carries the stars right, by the turn times the sphere's radius.
  camera.rotateY(0.05)
  const turned = look().get(centre[0])!
  assert.ok(Math.abs(turned.x - centre[1].x - (0.05 * 1.5 * Math.hypot(16, 10)) / 16) < 0.01, `moved ${turned.x - centre[1].x}`)
  assert.ok(Math.abs(turned.y - centre[1].y) < 0.01)
  sky.dispose()
})

test('a perspective camera sits at the centre of the same stars', () => {
  const sky = createStarSky(7),
    camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 2000)
  camera.position.set(5, 6, 7)
  camera.updateMatrixWorld(true)
  sky.update(camera, 1600, 1000)
  const stars = seen(sky, camera)
  assert.ok(stars.size > 1000 && stars.size < 2800, `${stars.size} stars in view`)
  sky.dispose()
})
