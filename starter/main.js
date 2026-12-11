import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createPlanetSystem } from 'planetory'

// An ordinary three.js renderer and camera. Nothing here is specific to Planetory.
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
document.body.append(renderer.domElement)

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)

// The planet. Change the kind or the seed, or build a world in the lab
// (https://planetory.ogre.se/lab/planet-viewer.html) and paste its settings here.
const system = createPlanetSystem(renderer, { kind: 'islands', seed: 42 })
camera.position.set(0, 0, system.radius * 3.5)

// Drag to look around, scroll to zoom.
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.enablePan = false
controls.minDistance = system.radius * 1.5
controls.maxDistance = system.radius * 12

await system.ready
renderer.setAnimationLoop(time => {
  controls.update()
  system.update(camera, time / 1000)
  system.render(camera)
})
