import * as THREE from 'three'
import { MapControls } from 'three/addons/controls/MapControls.js'
import { createPlanetSystem } from 'planetory'
import { giant } from '../customize/worlds.js'

const canvas = document.querySelector('canvas')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.toneMapping = THREE.ACESFilmicToneMapping
const scene = new THREE.Scene()
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 300)
camera.position.set(0, 68, 74)
const controls = new MapControls(camera, canvas)
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
controls.screenSpacePanning = true
controls.zoomToCursor = true
controls.minZoom = 0.5
controls.maxZoom = 40
controls.listenToKeyEvents(canvas)

let width, height
function resize() {
  // On mobile, innerWidth can still include the old canvas after a rotation.
  width = document.documentElement.clientWidth
  height = document.documentElement.clientHeight
  const aspect = width / height
  camera.top = Math.max(28, 35 / aspect)
  camera.bottom = -camera.top
  camera.right = camera.top * aspect
  camera.left = -camera.right
  camera.updateProjectionMatrix()
  scene.background.repeat.set(width / 1024, height / 1024)
  renderer.setSize(width, height)
}

// The shared scene needs just one backdrop.
function backdrop() {
  const image = document.createElement('canvas')
  image.width = image.height = 1536
  const ctx = image.getContext('2d')
  ctx.fillStyle = '#070910'
  ctx.fillRect(0, 0, image.width, image.height)
  ctx.fillStyle = '#d5e4ff'
  for (let i = 0; i < 2600; i++) {
    ctx.globalAlpha = 0.1 + Math.random() ** 3 * 0.8
    const size = 0.8 + Math.random() * 1.4
    ctx.fillRect(Math.random() * image.width, Math.random() * image.height, size, size)
  }
  const map = new THREE.CanvasTexture(image)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  return map
}
scene.background = backdrop()
resize()
addEventListener('resize', resize)

// A translucent shell with a moving highlight around the rim while the world loads.
const sphere = new THREE.SphereGeometry(1, 48, 32)
const loadingTime = { value: 0 }
function ghostMaterial(color) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { tint: { value: new THREE.Color(color) }, time: loadingTime },
    vertexShader: `
      varying vec3 viewNormal;
      void main() {
        viewNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 viewNormal;
      uniform vec3 tint;
      uniform float time;
      void main() {
        vec3 n = normalize(viewNormal);
        float rim = pow(1.0 - abs(n.z), 1.6);
        float sweep = smoothstep(0.5, 1.0, dot(n.xy, vec2(cos(time), -sin(time))));
        vec3 ice = vec3(0.65, 0.83, 1.0);
        vec3 color = mix(tint, ice, 0.45 + 0.55 * sweep);
        gl_FragColor = vec4(color, min(1.0, 0.09 + rim * (0.65 + 1.5 * sweep)));
        #include <colorspace_fragment>
      }
    `,
  })
}

function body(name, world, radius, color) {
  const group = new THREE.Group()
  const ghost = new THREE.Mesh(sphere, ghostMaterial(color))
  ghost.scale.setScalar(radius)
  group.add(ghost)
  scene.add(group)
  return { name, world, radius, group, position: group.position, ghost }
}

const star = body('Sun', { kind: 'star', style: 'solar', seed: 7 }, 3.25, '#ffd28a')

const up = new THREE.Vector3(0, 1, 0)
function planet(name, world, radius, color, { orbit, phase, year, day, tilt }) {
  const planetBody = body(name, world, radius, color)
  // Tilt the whole group once. Spin the surface around its local vertical.
  planetBody.group.rotation.z = THREE.MathUtils.degToRad(tilt)
  const orientation = new THREE.Quaternion()
  const sun = new THREE.Vector3()
  function move(seconds) {
    const angle = phase + (seconds * 2 * Math.PI) / year
    planetBody.position.set(orbit * Math.cos(angle), 0, orbit * Math.sin(angle))
    orientation.setFromAxisAngle(up, (seconds * 2 * Math.PI) / day)
    sun.subVectors(star.position, planetBody.position)
  }
  return { ...planetBody, orbit, sun, orientation, move }
}

const planets = [
  planet('Ember', { kind: 'desert', seed: 12, moons: 0 }, 1.35, '#cf8658', { orbit: 7.5, phase: 0.35, year: 80, day: 36, tilt: -3 }),
  planet('Maris', { kind: 'continents', seed: 7, moons: 0, cloudCover: 0.3 }, 1.95, '#6d99ae', {
    orbit: 13,
    phase: -2.35,
    year: 155,
    day: 30,
    tilt: 7,
  }),
  planet('Aurelia', { ...giant, moons: 0 }, 2.9, '#dbb68c', { orbit: 21, phase: -0.32, year: 260, day: 20, tilt: 9 }),
  planet('Boreas', { kind: 'ice-giant', seed: 21, moons: 0 }, 2.35, '#6398ce', { orbit: 29, phase: 2.82, year: 410, day: 24, tilt: -5 }),
]
const bodies = [star, ...planets]

const title = document.querySelector('h1')
const hint = document.querySelector('#follow')
if (matchMedia('(pointer: coarse)').matches) {
  document.querySelector('#gestures').textContent = 'One finger to rotate · Two to pan · Pinch to zoom'
}
let following
function zoom(value) {
  camera.zoom = THREE.MathUtils.clamp(value, controls.minZoom, controls.maxZoom)
  camera.updateProjectionMatrix()
}
function follow(body) {
  controls.reset()
  following = body
  title.textContent = body ? `Following ${body.name}` : 'Planetary system'
  if (body) {
    camera.position.add(body.position)
    controls.target.copy(body.position)
    zoom((Math.min(camera.top, camera.right) * (body.world.rings?.length ? 0.38 : 0.58)) / body.radius)
  }
}
document.querySelector('#reset').onclick = () => follow()
document.querySelector('#in').onclick = () => zoom(camera.zoom * 1.5)
document.querySelector('#out').onclick = () => zoom(camera.zoom / 1.5)

const path = new THREE.LineBasicMaterial({ color: '#343d50', toneMapped: false })
for (const body of planets) {
  const circle = new THREE.EllipseCurve(0, 0, body.orbit, body.orbit)
  const orbit = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(circle.getPoints(256)), path)
  orbit.rotation.x = Math.PI / 2
  scene.add(orbit)
}

let start
canvas.addEventListener('pointerdown', event => {
  start = event.isPrimary ? new THREE.Vector2(event.clientX, event.clientY) : null
})
canvas.addEventListener('click', event => {
  const point = new THREE.Vector2(event.clientX, event.clientY)
  if (!start || start.distanceTo(point) > 5) return
  if (!path.visible) return
  const screen = new THREE.Vector3()
  const body = planets.find(p => {
    screen.copy(p.position).project(camera)
    screen.set(((screen.x + 1) * width) / 2, ((1 - screen.y) * height) / 2, 0)
    const pixels = (p.radius * camera.zoom * height) / (2 * camera.top)
    return point.distanceTo(screen) < Math.max(16, pixels)
  })
  if (body) follow(body)
})

const pause = document.querySelector('#pause')
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches
function updatePause() {
  pause.textContent = paused ? 'Play' : 'Pause'
}
pause.onclick = () => {
  paused = !paused
  updatePause()
}
updatePause()

const status = document.querySelector('#status')
let loaded = false
let closed = false
let previous = 0
let seconds = 0
const delta = new THREE.Vector3()
renderer.setAnimationLoop(time => {
  if (previous && !paused) seconds += Math.min(0.1, (time - previous) / 1000)
  previous = time
  loadingTime.value = seconds * 3
  // Move both ends of the view with the planet, preserving the user's pan and tilt.
  if (following) delta.copy(following.position)
  for (const body of planets) body.move(seconds)
  if (following) {
    delta.subVectors(following.position, delta)
    camera.position.add(delta)
    controls.target.add(delta)
  }
  controls.update()
  camera.updateMatrixWorld()
  path.visible = camera.zoom <= 3
  hint.hidden = !path.visible
  for (const body of bodies) body.system?.update(camera, seconds)
  renderer.render(scene, camera)
})

async function loadBody(body, quality) {
  const system = createPlanetSystem(renderer, body.world, {
    quality,
    sky: false,
    sun: body.sun,
    orientation: body.orientation,
    companionPlane: up,
    initialTime: seconds,
  })
  body.pending = system
  try {
    await system.ready
    if (closed) return
    system.scene.scale.setScalar(body.radius / system.radius)
    body.group.clear().add(system.scene)
    if (body.system) void body.system.dispose()
    else body.ghost.material.dispose()
    body.system = system
  } catch (error) {
    void system.dispose()
    throw error
  } finally {
    body.pending = undefined
  }
}

const qualityButton = document.querySelector('#quality')
const levels = ['low', 'medium', 'high']
let quality = 'high'
async function load(quality) {
  qualityButton.disabled = true
  qualityButton.querySelector('strong').textContent = quality
  status.hidden = false
  status.textContent = 'Preparing planets…'
  renderer.setPixelRatio(Math.min(devicePixelRatio, { low: 1, medium: 1.5, high: 2 }[quality]))
  try {
    if (!loaded) {
      const results = await Promise.allSettled(bodies.map(body => loadBody(body, quality)))
      const failed = results.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
      sphere.dispose()
      loaded = true
    } else {
      // Keep the current picture without doubling GPU memory during a quality change.
      for (const body of bodies) {
        if (closed) return
        await loadBody(body, quality)
      }
    }
    status.hidden = true
    status.textContent = 'Ready'
  } catch (error) {
    status.textContent = String(error)
  } finally {
    qualityButton.disabled = false
  }
}
qualityButton.onclick = () => {
  quality = levels[(levels.indexOf(quality) + 1) % levels.length]
  void load(quality)
}

addEventListener('pagehide', event => {
  if (event.persisted) return
  closed = true
  renderer.setAnimationLoop(null)
  controls.dispose()
  for (const body of bodies) {
    void body.pending?.dispose()
    void body.system?.dispose()
  }
  renderer.dispose()
})

// Let the first frame of spheres paint before starting the builds.
requestAnimationFrame(() => requestAnimationFrame(() => load(quality)))
