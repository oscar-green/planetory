import * as THREE from 'three'
import { createPlanetSystem, newWorld, type KindId } from 'planetory'
const query = new URLSearchParams(location.search)
const kind = query.get('kind') as KindId
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
renderer.setSize(800, 600)
renderer.setPixelRatio(1)
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const camera = new THREE.OrthographicCamera(-32, 32, 24, -24, 1, 4000)
camera.position.set(0, 0, 1000)
camera.lookAt(0, 0, 0)
const world = {
  ...newWorld(kind, 7),
  moons: query.has('bare') ? 0 : 1,
  ...(kind === 'giant' && !query.has('bare') ? { rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }] } : {}),
}
const system = createPlanetSystem(renderer, world, { quality: 'high', sky: false })
await system.ready
// The clock and camera never advance; both versions draw the same prepared state.
for (let frame = 0; frame < 10; frame++) {
  await new Promise(requestAnimationFrame)
  system.update(camera, 0)
  system.render(camera)
}
document.body.dataset.ready = 'true'
document.body.dataset.three = THREE.REVISION
addEventListener(
  'pagehide',
  () => {
    void system.dispose()
    renderer.dispose()
  },
  { once: true },
)
