import * as THREE from 'three'
import { CELESTIAL_EMITTER_LAYER, CELESTIAL_OCCLUDER_LAYER } from './layers.js'

const projection = new THREE.Matrix4()
const corner = new THREE.Vector3()

/** When the opaque disc covers the canvas, every star and the entire
 * atmosphere limb are behind it. Keep the normal passes for custom emitters. */
export function planetCoversSky(
  scene: THREE.Scene,
  planet: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>,
  limb: THREE.Object3D,
  camera: THREE.Camera,
) {
  if (
    !(camera instanceof THREE.OrthographicCamera) ||
    !scene.visible ||
    scene.overrideMaterial ||
    planet.parent !== scene ||
    !planet.visible ||
    !camera.layers.test(planet.layers) ||
    !planet.layers.isEnabled(CELESTIAL_OCCLUDER_LAYER)
  )
    return false
  const material = planet.material
  if (
    !material.visible ||
    !material.depthTest ||
    !material.depthWrite ||
    material.transparent ||
    material.wireframe ||
    material.clippingPlanes?.length
  )
    return false
  camera.updateWorldMatrix(true, false)
  projection.multiplyMatrices(camera.matrixWorldInverse, planet.matrixWorld)
  const radius = planet.geometry.parameters.radius
  const m = projection.elements
  const extent = radius * Math.hypot(m[2], m[6], m[10])
  // The star shell reaches 2% in from the far plane. Keep both it and the
  // near clip plane outside the planet before relying on its depth.
  if (-m[14] - extent <= camera.near || -m[14] + extent >= camera.far * 0.98) return false
  projection.premultiply(camera.projectionMatrix)
  const depth = projection.elements[14]
  projection.invert()
  // At the centre depth, a rectangle with all four corners inside the
  // sphere is entirely inside. Allow for facets and subpixel jitter.
  for (let x = -1; x <= 1; x += 2)
    for (let y = -1; y <= 1; y += 2)
      if (!(corner.set(x, y, depth).applyMatrix4(projection).lengthSq() < 0.96 * radius * radius)) return false
  let custom = false
  scene.traverseVisible(object => {
    if (object !== limb && object.layers.isEnabled(CELESTIAL_EMITTER_LAYER)) custom = true
  })
  return !custom
}

/** Stars per square CSS pixel, about 2600 on a laptop-sized view. */
const STARS_PER_PIXEL = 0.00125
/** A whole sphere of stars: a view shows a small part of it. */
const SPHERE_STARS = 100000
/** An orthographic view's star sphere, in half-diagonals of the view: larger is more even, and turns faster. */
const FLAT_SPHERE = 1.5

/**
 * Background stars behind everything else: a sphere of stars around the
 * camera, which stay put in the world while it turns. A perspective camera
 * sits at its centre. An orthographic camera sees along one direction, where
 * stars at infinity would all coincide, so it sees the far half of a sphere a
 * little larger than its view, flat on: a turn of the camera sweeps the stars
 * across the view, and a move or a zoom leaves them where they are. Either way
 * the centre of the view holds the same number of stars per pixel.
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
  // An orthographic view's sphere is flattened along the view, which no position, turn and scale can say.
  object.matrixAutoUpdate = false
  let points: THREE.Points | undefined
  /** Built the first time the stars are drawn. */
  function stars() {
    let state = seed >>> 0 || 1
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 4294967296
    }
    const positions = new Float32Array(SPHERE_STARS * 3),
      colours = new Float32Array(SPHERE_STARS * 3)
    for (let i = 0; i < SPHERE_STARS; i++) {
      const z = random() * 2 - 1,
        angle = random() * Math.PI * 2,
        r = Math.sqrt(1 - z * z)
      positions.set([r * Math.cos(angle), r * Math.sin(angle), z], i * 3)
      // Mostly faint, a few bright; warm and cool tints.
      const brightness = 0.08 + random() ** 6 * 0.9,
        warmth = random() * 2 - 1
      colours.set([brightness * (1 + warmth * 0.12), brightness, brightness * (1 - warmth * 0.12)], i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3))
    const built = new THREE.Points(geometry, material)
    built.frustumCulled = false
    object.add(built)
    return built
  }
  const direction = new THREE.Vector3(),
    position = new THREE.Vector3()
  return {
    /** Not part of any scene: the system's own `render` draws it behind the planet. */
    object,
    /**
     * Keep the stars around the camera, just inside the far plane, at the same
     * number per pixel whatever the view's size in CSS pixels.
     */
    update(camera: THREE.Camera, width: number, height: number) {
      camera.updateWorldMatrix(true, false)
      points ??= stars()
      camera.getWorldPosition(position)
      const far = (camera as THREE.PerspectiveCamera | THREE.OrthographicCamera).far ?? 1000
      let count: number
      if (camera instanceof THREE.OrthographicCamera) {
        const across = camera.right - camera.left,
          radius = (FLAT_SPHERE * Math.hypot(across, camera.top - camera.bottom)) / 2 / camera.zoom
        // Seen flat on, a star lies where it does on the sphere, less its part along the view. That part
        // instead sets its depth, mirrored about the far plane: the half of the sphere ahead of the camera
        // lands just inside the plane, behind every body, and the half behind the camera beyond it, undrawn.
        camera.getWorldDirection(direction)
        const depth = far * 0.02,
          along = -(radius + depth),
          { x, y, z } = direction
        position.addScaledVector(direction, far)
        object.matrix.set(
          radius + along * x * x,
          along * x * y,
          along * x * z,
          position.x,
          along * y * x,
          radius + along * y * y,
          along * y * z,
          position.y,
          along * z * x,
          along * z * y,
          radius + along * z * z,
          position.z,
          0,
          0,
          0,
          1,
        )
        // Stars per square pixel at the centre of the view, where the sphere faces the camera.
        const pixels = (radius * camera.zoom * width) / across
        count = STARS_PER_PIXEL * pixels * pixels * 4 * Math.PI
      } else {
        object.matrix.makeScale(far * 0.98, far * 0.98, far * 0.98).setPosition(position)
        // Pixels per radian at the view's centre, so its square is pixels per steradian.
        const focal = (Math.abs(camera.projectionMatrix.elements[5]) * height) / 2
        count = STARS_PER_PIXEL * focal * focal * 4 * Math.PI
      }
      points.geometry.setDrawRange(0, Math.min(SPHERE_STARS, Math.round(count)))
      object.updateMatrixWorld(true)
    },
    dispose() {
      points?.geometry.dispose()
      material.dispose()
    },
  }
}
