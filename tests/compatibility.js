// The page each three.js release draws: fixed camera, fixed clock, so releases can be compared pixel by pixel.
import * as THREE from 'three'
import { createPlanetSystem, newWorld } from 'planetory'

const query = new URLSearchParams(location.search)
const kind = query.get('kind'),
  compositor = query.get('path') === 'compositor'
try {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(800, 600)
  renderer.setPixelRatio(1)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  document.body.append(renderer.domElement)
  const camera = new THREE.OrthographicCamera(-32, 32, 24, -24, 1, 4000)
  camera.position.set(0, 0, 1000)
  const rings = kind === 'giant' ? { rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }] } : {}
  const system = createPlanetSystem(renderer, { ...newWorld(kind, 7), moons: 1, ...rings }, { quality: 'high', sky: compositor })
  const scene = new THREE.Scene()
  scene.add(system.scene)
  await system.ready
  for (let frame = 0; frame < 10; frame++) {
    await new Promise(requestAnimationFrame)
    system.update(camera, 0)
    if (compositor) system.render(camera)
    else renderer.render(scene, camera)
  }
  document.body.dataset.three = THREE.REVISION
} catch (error) {
  document.body.dataset.error = String(error?.stack ?? error)
}
document.body.dataset.ready = 'true'
