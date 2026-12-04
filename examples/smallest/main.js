import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)

const world = newWorld('islands', 42)
const system = createPlanetSystem(renderer, world, { quality: 'medium' })

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
camera.position.set(0, 0, system.radius * 3.5)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)

await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})

// Below: only for this repository's example page and its tests.
document.querySelector('#status')?.replaceChildren('Ready')
addEventListener(
  'pagehide',
  () => {
    removeEventListener('resize', resize)
    renderer.setAnimationLoop(null)
    void system.dispose()
    renderer.dispose()
  },
  { once: true },
)
