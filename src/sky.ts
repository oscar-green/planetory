import * as THREE from 'three'

/** Stars per square CSS pixel, about 2600 on a laptop-sized view. */
const STARS_PER_PIXEL = 0.00125
/** A flat field's stars, and a whole sphere's: a view shows a small part of the sphere. */
const FIELD_STARS = 8000,
  SPHERE_STARS = 60000

/**
 * Background stars behind everything else. A perspective camera sits at the
 * centre of a sphere of stars, which stay put in the world while it turns. An
 * orthographic camera sees along one direction, so it gets a flat field that
 * fills its view. Either way the view holds the same number of stars per pixel.
 */
export function createStarSky(seed: number) {
  // Additive: a star adds its light to the air it is seen through, and never darkens it.
  const material = new THREE.PointsMaterial({
    size: 1.6,
    sizeAttenuation: false,
    vertexColors: true,
    depthWrite: false,
    toneMapped: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
  })
  const object = new THREE.Group()
  function stars(count: number, place: (random: () => number) => [number, number, number]) {
    let state = seed >>> 0 || 1
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 4294967296
    }
    const positions = new Float32Array(count * 3),
      colours = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      positions.set(place(random), i * 3)
      // Mostly faint, a few bright; warm and cool tints.
      const brightness = 0.08 + random() ** 6 * 0.9,
        warmth = random() * 2 - 1
      colours.set([brightness * (1 + warmth * 0.12), brightness, brightness * (1 - warmth * 0.12)], i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3))
    const points = new THREE.Points(geometry, material)
    points.frustumCulled = false
    object.add(points)
    return points
  }
  // Each is built the first time a camera of its kind is used.
  let field: THREE.Points | undefined, sphere: THREE.Points | undefined
  const direction = new THREE.Vector3()
  return {
    /** Not part of any scene: the system's own `render` draws it behind the planet. */
    object,
    /**
     * Keep the stars filling the view, just inside the far plane, at the same
     * number per pixel whatever the view's size in CSS pixels.
     */
    update(camera: THREE.Camera, width: number, height: number) {
      camera.updateWorldMatrix(true, false)
      const flat = camera instanceof THREE.OrthographicCamera
      let count: number
      if (flat) {
        field ??= stars(FIELD_STARS, random => [random() * 2 - 1, random() * 2 - 1, 0])
        const half = Math.max(camera.right - camera.left, camera.top - camera.bottom) / 2 / camera.zoom
        camera.getWorldDirection(direction)
        camera.getWorldPosition(object.position).addScaledVector(direction, camera.far * 0.98)
        camera.getWorldQuaternion(object.quaternion)
        object.scale.set(half, half, 1)
        count = STARS_PER_PIXEL * Math.max(width, height) ** 2
      } else {
        sphere ??= stars(SPHERE_STARS, random => {
          const z = random() * 2 - 1,
            angle = random() * Math.PI * 2,
            r = Math.sqrt(1 - z * z)
          return [r * Math.cos(angle), r * Math.sin(angle), z]
        })
        const far = (camera as THREE.PerspectiveCamera).far ?? 1000
        camera.getWorldPosition(object.position)
        object.quaternion.identity()
        object.scale.setScalar(far * 0.98)
        // Pixels per radian at the view's centre, so its square is pixels per steradian.
        const focal = (Math.abs(camera.projectionMatrix.elements[5]) * height) / 2
        count = STARS_PER_PIXEL * focal * focal * 4 * Math.PI
      }
      if (field) field.visible = flat
      if (sphere) sphere.visible = !flat
      const shown = flat ? field! : sphere!
      shown.geometry.setDrawRange(0, Math.min(shown.geometry.getAttribute('position').count, Math.round(count)))
      object.updateMatrixWorld(true)
    },
    dispose() {
      field?.geometry.dispose()
      sphere?.geometry.dispose()
      material.dispose()
    },
  }
}
