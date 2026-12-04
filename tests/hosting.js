// The page for tests/hosting.mjs: one system drawn the ways a host may place and view it.
import * as THREE from 'three'
import { createPlanetSystem } from 'planetory'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'

const WIDTH = 400,
  HEIGHT = 300
const report = {}
try {
  const createRenderer = options => {
    const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, ...options })
    renderer.setSize(WIDTH, HEIGHT)
    renderer.setPixelRatio(1)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    document.body.append(renderer.domElement)
    return renderer
  }
  const renderer = createRenderer()
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 4000)
  const frame = () => new Promise(requestAnimationFrame)

  /** Draw a few frames at a fixed clock, then read the canvas. */
  async function picture(system, draw, from = renderer) {
    for (let i = 0; i < 4; i++) {
      await frame()
      system.update(camera, 0)
      draw()
    }
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4),
      gl = from.getContext()
    from.setRenderTarget(null)
    gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    return pixels
  }
  const difference = (a, b) => {
    let max = 0,
      total = 0
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i])
      total += d
      if (d > max) max = d
    }
    return { max, mean: total / a.length }
  }
  /** How many pixels of the top-left corner, empty space in these views, are bright. */
  const cornerLights = pixels => {
    let count = 0
    for (let y = HEIGHT - 60; y < HEIGHT; y++)
      for (let x = 0; x < 100; x++) if (Math.max(...pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)) > 60) count++
    return count
  }
  /** The brightest channel of the pixel a world position lands on. */
  const at = (pixels, position) => {
    const p = position.clone().project(camera)
    if (Math.abs(p.x) >= 1 || Math.abs(p.y) >= 1) throw new Error('The sampled position is outside the view')
    const x = Math.floor(((p.x + 1) / 2) * WIDTH),
      y = Math.floor(((p.y + 1) / 2) * HEIGHT)
    return Math.max(...pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3))
  }

  // A ringed giant with four moons, in a host scene, under a group the host moves.
  const scene = new THREE.Scene()
  const parent = new THREE.Group()
  scene.add(parent)
  const ringed = { kind: 'giant', seed: 7, moons: 4, rings: [{ inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }] }
  const giant = createPlanetSystem(renderer, ringed, { quality: 'low' })
  parent.add(giant.scene)
  await giant.ready
  const eye = new THREE.Vector3(0, giant.radius * 1.2, giant.radius * 6)
  const place = (scale = 1) => {
    camera.position.copy(eye).multiplyScalar(scale).add(parent.position)
    camera.lookAt(parent.position)
  }
  const own = () => renderer.render(scene, camera)

  place()
  const reference = await picture(giant, own)
  report.lit = reference.reduce((count, value, i) => count + (i % 4 === 0 && value > 40 ? 1 : 0), 0) / (WIDTH * HEIGHT)

  parent.position.set(3000, -400, 120)
  place()
  report.moved = difference(reference, await picture(giant, own))

  parent.position.set(0, 0, 0)
  giant.scene.scale.setScalar(0.5)
  place(0.5)
  report.scaled = difference(reference, await picture(giant, own))
  giant.scene.scale.setScalar(1)

  // The host's lights, environment-free fog and all: none of it reaches the system.
  place()
  const lights = [new THREE.DirectionalLight(0xff0000, 6), new THREE.AmbientLight(0x00ff00, 3)]
  scene.add(...lights)
  scene.fog = new THREE.Fog(0xff00ff, 1, 40)
  report.hostLights = difference(reference, await picture(giant, own))
  scene.remove(...lights)
  scene.fog = null

  // A host object through the planet: half in front, half behind, with a logarithmic depth buffer too.
  const bar = () => new THREE.Mesh(new THREE.BoxGeometry(giant.radius * 6, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff00ff }))
  const through = bar()
  through.rotation.y = 0.6
  scene.add(through)
  const crossed = await picture(giant, own)
  scene.remove(through)
  // The bar shows beside the planet, and the planet hides its middle: the centre pixel is not magenta.
  report.barShown = difference(reference, crossed).mean > 0.2
  report.barHidden = crossed[((HEIGHT / 2) * WIDTH + WIDTH / 2) * 4 + 1] > 60
  {
    const deep = createRenderer({ logarithmicDepthBuffer: true })
    const other = createPlanetSystem(deep, ringed, { quality: 'low' })
    const deepScene = new THREE.Scene()
    const deepBar = bar()
    deepBar.rotation.y = 0.6
    deepScene.add(other.scene, deepBar)
    await other.ready
    report.logDepth = difference(crossed, await picture(other, () => deep.render(deepScene, camera), deep))
    await other.dispose()
    deep.dispose()
    deep.domElement.remove()
  }

  parent.remove(giant.scene)
  await giant.dispose()

  // Air beside the limb, seen from close by a perspective camera, lit from the right.
  const earth = createPlanetSystem(
    renderer,
    { kind: 'continents', seed: 7, moons: 0 },
    { quality: 'low', sun: new THREE.Vector3(1, 0, 0.4) },
  )
  scene.add(earth.scene)
  await earth.ready
  const distance = earth.radius * 4
  camera.position.set(0, 0, distance)
  camera.lookAt(0, 0, 0)
  const close = await picture(earth, own)
  // The silhouette of a sphere seen from a finite distance is a circle in front of its centre.
  const rim = earth.radius * Math.sqrt(1 - (earth.radius / distance) ** 2),
    depth = earth.radius ** 2 / distance
  report.air = at(close, new THREE.Vector3(rim * 1.012, 0, depth))
  report.space = at(close, new THREE.Vector3(rim * 1.9, 0, depth))
  report.ground = at(close, new THREE.Vector3(rim * 0.5, 0, earth.radius))
  // The picture does not depend on the renderer's tone mapping setting, and survives a post-processing chain.
  renderer.toneMapping = THREE.NoToneMapping
  report.noToneMapping = difference(close, await picture(earth, own))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(new OutputPass())
  report.postProcessing = difference(close, await picture(earth, () => composer.render()))
  composer.dispose()
  // Stars belong to the system's own draw, behind a perspective camera too. A host's scene gets none.
  report.sceneStars = cornerLights(close)
  report.stars = cornerLights(await picture(earth, () => earth.render(camera)))
  await earth.dispose()
} catch (error) {
  report.error = String(error?.stack ?? error)
}
document.body.dataset.report = JSON.stringify(report)
