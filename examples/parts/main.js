import * as THREE from 'three'
import { newWorld, resolveWorld, worldToJson } from 'planetory'
import { createSurfaceView, requestPlanetPixels } from 'planetory/parts'

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
camera.position.set(0, 0, 55)
const world = newWorld('islands', 42)
const { body, style } = resolveWorld(world)
const view = createSurfaceView(12, body, { uniforms: {}, declarations: '', enabled: false }, { quality: 'medium', style })
const request = requestPlanetPixels(body, style.air)
view.install(await request.data)
await view.prepare?.(renderer, 0)
view.mesh.visible = true
scene.add(view.mesh)
const sun = new THREE.Vector3(1, 0.4, 1).normalize()
const towardViewer = new THREE.Vector3(0, 0, 1)
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
resize()
addEventListener('resize', resize)
renderer.setAnimationLoop(time => {
  view.update(sun, towardViewer, time / 1000)
  renderer.render(scene, camera)
})
// Save the world recipe, never the transient textures or mesh.
const saved = worldToJson(world)
document.body.dataset.saved = saved
document.querySelector('#status').textContent = 'Ready'
addEventListener(
  'pagehide',
  () => {
    renderer.setAnimationLoop(null)
    removeEventListener('resize', resize)
    request.cancel()
    scene.remove(view.mesh)
    void view.dispose()
    renderer.dispose()
  },
  { once: true },
)
