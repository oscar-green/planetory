import * as THREE from 'three'

/** Stars per square CSS pixel of the field's square, about 2600 on a laptop-sized view. */
const STARS_PER_PIXEL = 0.00125

/**
 * A plain field of background stars that stays fixed on screen: it hangs in
 * front of the far plane of an orthographic camera and is drawn at full
 * density by the sky compositor.
 */
export function createStarSky(seed: number, count = 8000) {
  let state = seed >>> 0 || 1
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const positions = new Float32Array(count * 3),
    colours = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    positions.set([random() * 2 - 1, random() * 2 - 1, 0], i * 3)
    // Mostly faint, a few bright; warm and cool tints.
    const brightness = 0.08 + random() ** 6 * 0.9,
      warmth = random() * 2 - 1
    colours.set([brightness * (1 + warmth * 0.12), brightness, brightness * (1 - warmth * 0.12)], i * 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3))
  const material = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false, toneMapped: false })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  points.userData.fullDensitySky = true
  const object = new THREE.Group()
  object.add(points)
  const direction = new THREE.Vector3()
  return {
    object,
    /**
     * Keep the field filling the view, just inside the far plane, at the same
     * number of stars per pixel whatever the view's size in CSS pixels.
     */
    update(camera: THREE.Camera, viewPixels: number) {
      if (!(camera instanceof THREE.OrthographicCamera)) return
      camera.updateMatrixWorld()
      camera.getWorldDirection(direction)
      const width = (camera.right - camera.left) / 2 / camera.zoom,
        height = (camera.top - camera.bottom) / 2 / camera.zoom
      object.position.copy(camera.position).addScaledVector(direction, camera.far * 0.98)
      object.quaternion.copy(camera.quaternion)
      object.scale.set(Math.max(width, height), Math.max(width, height), 1)
      object.updateMatrixWorld(true)
      geometry.setDrawRange(0, Math.min(count, Math.round(STARS_PER_PIXEL * viewPixels * viewPixels)))
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
