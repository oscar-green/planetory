// The page for tests/hosting.mjs: one system drawn the ways a host may place and view it.
import * as THREE from 'three'
import { CELESTIAL_EMITTER_LAYER, createPlanetSystem, preloadPlanet, resolveWorld } from 'planetory'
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
  const preload = preloadPlanet(ringed)
  await preload.ready
  const options = { quality: 'low' }
  const giant = createPlanetSystem(renderer, ringed, options)
  preload.cancel()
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

  // The host can supply exactly the default pose, then change it independently of the clock.
  const resolved = resolveWorld(ringed)
  options.orientation = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(resolved.axisTilt, resolved.spinPhase, resolved.axisLongitude, 'ZXY'),
  )
  options.companionPlane = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(resolved.axisTilt, 0, resolved.axisLongitude, 'ZXY'))
  report.hostPose = difference(reference, await picture(giant, own))
  options.orientation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.4))
  report.turned = difference(reference, await picture(giant, own))
  delete options.orientation
  options.companionPlane.set(1, 0, 0)
  report.orbitalPlane = difference(reference, await picture(giant, own))
  delete options.companionPlane
  giant.ring.visible = false
  giant.moons[0].visible = false
  await picture(giant, own)
  report.hiddenShadows = giant.planet.material.uniforms.uRingOuter.value === 0 && giant.planet.material.uniforms.uMoons.value[0].w === 0
  giant.ring.visible = giant.moons[0].visible = true

  // Public bloom selection and extra host layers need no names or private uniforms.
  report.emitters = 0
  giant.scene.traverse(object => {
    if (object.layers.isEnabled(CELESTIAL_EMITTER_LAYER)) report.emitters++
  })
  for (const object of [giant.planet, ...giant.moons]) object.layers.enable(9)
  report.hostLayers = difference(reference, await picture(giant, own))

  // Warm the actual offscreen configuration using only public three.js methods.
  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType })
  const uploaded = new Set()
  giant.scene.traverse(object => {
    const materials = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : []
    for (const material of materials) {
      const values = [...Object.values(material), ...Object.values(material.uniforms ?? {}).map(uniform => uniform.value)]
      for (const value of values)
        if (value?.isTexture && !value.isRenderTargetTexture && !uploaded.has(value)) {
          renderer.initTexture(value)
          uploaded.add(value)
        }
    }
  })
  giant.update(camera, 0)
  const previous = renderer.getRenderTarget()
  let compilation
  try {
    renderer.setRenderTarget(target)
    compilation = renderer.compileAsync(scene, camera)
  } finally {
    renderer.setRenderTarget(previous)
  }
  await compilation
  renderer.setRenderTarget(target)
  renderer.render(scene, camera)
  const programs = renderer.info.programs.length
  renderer.render(scene, camera)
  report.hostWarm = uploaded.size > 0 && renderer.info.programs.length === programs
  renderer.setRenderTarget(previous)
  target.dispose()

  const fallback = createPlanetSystem(renderer, ringed, { quality: 'low', sky: false, shadows: false })
  await fallback.ready
  const fallbackScene = new THREE.Scene()
  fallbackScene.add(fallback.scene, new THREE.AmbientLight(0xffffff, 1))
  const fallbackPixels = await picture(fallback, () => renderer.render(fallbackScene, camera))
  report.fallbackLit = fallbackPixels.some((value, i) => i % 4 === 0 && value > 40)
  await fallback.dispose()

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

  // Put the weather map's longitude seam one pixel right of centre. Moving
  // the view by one pixel changes which derivative quads straddle the wrap.
  parent.position.set(0, 0, 0)
  camera.position.set(0, 0, 3 * giant.radius)
  camera.lookAt(0, 0, 0)
  options.orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 + 0.006)
  options.sun = new THREE.Vector3(0.6, 0.11, 1)
  options.companionPlane = new THREE.Vector3(0, 1, 0)
  giant.ring.visible = false
  for (const moon of giant.moons) moon.visible = false
  // Inspect the high-DPI samples before the temporal resolve blends them.
  const footprint = giant.planet.material.uniforms.uFootprint
  footprint.value = 0.45
  const centred = await picture(giant, own)
  camera.setViewOffset(WIDTH, HEIGHT, 1, 0, WIDTH, HEIGHT)
  const shifted = await picture(giant, own)
  camera.clearViewOffset()
  footprint.value = 1
  let seamError = 0
  for (let y = 0; y < HEIGHT; y++)
    for (let c = 0; c < 3; c++) {
      const i = (y * WIDTH + WIDTH / 2) * 4 + c
      seamError += Math.abs(centred[i] - shifted[i - 4])
    }
  report.gasSeam = seamError / (HEIGHT * 3)

  // Edge-on ring, grazing sun. Every shadow pixel spans many ringlets, so
  // alternating opaque and clear texels should look like their mean opacity.
  giant.ring.visible = true
  const map = giant.ring.material.map
  const shadow = alpha => {
    for (let i = 0; i < map.image.width; i++) map.image.data[i * 4 + 3] = alpha(i)
    map.needsUpdate = true
    return picture(giant, own)
  }
  const mean = await shadow(() => 128)
  report.shadowContrast = difference(mean, await shadow(() => 0)).mean
  report.shadowAlias = difference(mean, await shadow(i => (i % 2) * 255)).mean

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

  // Inspect the surface helpers on the GPU, without clouds, tone mapping or
  // the camera motion that would otherwise move the samples during a zoom.
  const ground = earth.planet.material
  ground.fragmentShader =
    ground.fragmentShader.slice(0, ground.fragmentShader.lastIndexOf('void main()')) +
    `
    void main() {
      vec3 n=normalize(vDirection);
      vec2 uv=sphereUv(n);
      vec2 dv=vec2(0.0,0.07/float(textureSize(uField,0).y));
      float rise=sampleGeographyField(uv+dv).r-sampleGeographyField(uv-dv).r;
      float north=slopeVector(n,geographyGradient(uv)).y;
      // Straddle the second band's cutoff. Its weight is almost zero on both sides.
      float fp=0.6/(30.0*2.03);
      float a=latticeFbm(n,30.0,6,0.65,fp*0.999);
      float b=latticeFbm(n,30.0,6,0.65,fp*1.001);
      gl_FragColor=vec4(abs(rise)>0.00015 ? (north*rise>0.0 ? 1.0 : 0.5) : 0.0,abs(a-b),0.0,1.0);
    }`
  ground.needsUpdate = true
  const slopes = await picture(earth, own)
  let matches = 0,
    reversed = 0,
    jump = 0
  // Only inspect the central patch, fully inside the disc.
  for (let y = HEIGHT / 2 - 40; y < HEIGHT / 2 + 40; y++)
    for (let x = WIDTH / 2 - 40; x < WIDTH / 2 + 40; x++) {
      const i = (y * WIDTH + x) * 4
      if (slopes[i] === 255) matches++
      else if (slopes[i] > 0) reversed++
      jump = Math.max(jump, slopes[i + 1])
    }
  report.terrain = { matches, reversed, jump }
  await earth.dispose()
  scene.remove(earth.scene)

  // Measure arrival through public renderer counters, including nested simulation draws.
  // Start just before a snapshot boundary; the first shown frame is just after it.
  report.arrival = {}
  for (const kind of ['continents', 'giant']) {
    const initialTime = 12349.99
    const destination = createPlanetSystem(renderer, { kind, seed: 7, moons: 0 }, { initialTime, quality: 'low', sky: false })
    await destination.ready
    const hostScene = new THREE.Scene().add(destination.scene)
    camera.position.set(0, 0, destination.radius * 4)
    camera.lookAt(0, 0, 0)
    const autoReset = renderer.info.autoReset
    renderer.info.autoReset = false
    const drawCalls = time => {
      destination.update(camera, time)
      renderer.info.reset()
      renderer.render(hostScene, camera)
      return renderer.info.render.calls
    }
    try {
      const first = drawCalls(initialTime + 0.02)
      const ordinary = []
      for (let frameIndex = 0; frameIndex < 240; frameIndex++) {
        await frame()
        ordinary.push(drawCalls(initialTime + 0.04 + frameIndex / 10))
      }
      report.arrival[kind] = { first, min: Math.min(...ordinary), max: Math.max(...ordinary) }
    } finally {
      renderer.info.autoReset = autoReset
      await destination.dispose()
    }
  }
} catch (error) {
  report.error = String(error?.stack ?? error)
}
document.body.dataset.report = JSON.stringify(report)
