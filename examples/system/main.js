import * as THREE from 'three'
import { MapControls } from 'three/addons/controls/MapControls.js'
import { createPlanetSystem } from 'planetory'
import { giant } from '../customize/worlds.js'

const canvas = document.querySelector('canvas')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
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

const star = createPlanetSystem(renderer, { kind: 'star', style: 'solar', seed: 7 }, { sky: false })
star.scene.scale.setScalar(3.25 / star.radius)

// Distances and periods are chosen for the view. Each planet has its own direction to the same sun.
function planet(name, world, radius, orbit, phase, period) {
  const light = new THREE.Vector3()
  const system = createPlanetSystem(renderer, world, { sun: light, sky: false })
  system.scene.scale.setScalar(radius / system.radius)
  const position = system.scene.position
  function move(seconds) {
    const angle = phase + (seconds * 2 * Math.PI) / period
    position.set(orbit * Math.cos(angle), 0, orbit * Math.sin(angle))
    light.subVectors(star.scene.position, position)
  }
  return { name, system, position, radius, orbit, move }
}

const planets = [
  planet('Ember', { kind: 'desert', seed: 12, moons: 0 }, 1.35, 7.5, 0.35, 80),
  planet('Maris', { kind: 'continents', seed: 7, moons: 0, cloudCover: 0.3 }, 1.95, 13, -2.35, 155),
  planet('Aurelia', { ...giant, moons: 0 }, 2.9, 21, -0.32, 260),
  planet('Boreas', { kind: 'ice-giant', seed: 21, moons: 0 }, 2.35, 29, 2.82, 410),
]
const systems = [star, ...planets.map(body => body.system)]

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
    zoom((Math.min(camera.top, camera.right) * (body.system.ring ? 0.38 : 0.58)) / body.radius)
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
  const label = document.createElement('button')
  label.className = 'label'
  label.textContent = body.name
  label.hidden = true
  label.onclick = () => follow(body)
  document.body.append(label)
  body.label = label
  body.screen = new THREE.Vector3()
}

let start
canvas.addEventListener('pointerdown', event => {
  start = event.isPrimary ? new THREE.Vector2(event.clientX, event.clientY) : null
})
canvas.addEventListener('click', event => {
  const point = new THREE.Vector2(event.clientX, event.clientY)
  if (!start || start.distanceTo(point) > 5) return
  const body = planets.find(p => !p.label.hidden && point.distanceTo(p.screen) < Math.max(16, p.pixels))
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
let ready = false
let previous = 0
let seconds = 0
const delta = new THREE.Vector3()
renderer.setAnimationLoop(time => {
  if (ready && !paused) seconds += Math.min(0.1, (time - previous) / 1000)
  previous = time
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
  if (ready) {
    path.visible = camera.zoom <= 3
    hint.hidden = !path.visible
    for (const system of systems) system.update(camera, seconds)
    for (const body of planets) {
      const { screen, label } = body
      label.hidden = !path.visible
      if (label.hidden) continue
      screen.copy(body.position).project(camera)
      const above = screen.y > 0
      screen.set(((screen.x + 1) * width) / 2, ((1 - screen.y) * height) / 2, 0)
      body.pixels = (body.radius * camera.zoom * height) / (2 * camera.top)
      const y = above ? screen.y - body.pixels : screen.y + body.pixels
      label.style.transform = `translate(-50%, ${above ? '-100%' : '0'}) translate(${screen.x}px, ${y}px)`
    }
  }
  renderer.render(scene, camera)
})

addEventListener('pagehide', event => {
  if (event.persisted) return
  renderer.setAnimationLoop(null)
  controls.dispose()
  for (const system of systems) void system.dispose()
  renderer.dispose()
})

try {
  await Promise.all(systems.map(system => system.ready))
  for (const system of systems) scene.add(system.scene)
  ready = true
  status.hidden = true
  status.textContent = 'Ready'
} catch (error) {
  status.textContent = String(error)
}
