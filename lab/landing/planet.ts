// The landing page's planet: the package itself, drawing one world behind the headline.
// Loaded by main.ts after the page; hero.webp is this planet's first frame.
import * as THREE from 'three'
import { createPlanetSystem, type WorldDescription } from 'planetory'

const WORLD: WorldDescription = { kind: 'continents', style: 'lit', seed: 7, cloudCover: 0.4, moons: 1 }
/** Clock seconds per real second, as in the lab: a day is 2400 clock seconds. */
const SPEED = 3
/** The planet's radius as a share of half the smaller side of `.hero-planet`. */
const FILL = 0.92
/** How far the camera stands from the planet; an orthographic view looks the same from any distance. */
const DISTANCE = 1000

const hero = document.querySelector<HTMLElement>('.hero')!
/** Where the page's layout wants the planet; the canvas itself fills the hero. */
const spot = document.querySelector<HTMLElement>('.hero-planet')!

// Without WebGL the page keeps its still picture.
start().catch(error => console.warn('Planetory could not draw the live planet.', error))

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(2, devicePixelRatio))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  const canvas = renderer.domElement
  hero.prepend(canvas)
  // Orthographic, so the planet is the same picture wherever the layout puts it: the still matches at any window size.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000)
  // `sky=0` leaves out the stars, for the still (scripts/landingShots.mjs).
  const system = createPlanetSystem(renderer, WORLD, { sky: new URLSearchParams(location.search).get('sky') !== '0' })

  // The camera circles the planet, which stays put under its sun: turning it shows the night side.
  let azimuth = -0.5,
    elevation = 0.22,
    time = 0,
    last = 0
  function frame() {
    const width = hero.clientWidth,
      height = hero.clientHeight
    renderer.setSize(width, height, false)
    const box = spot.getBoundingClientRect(),
      base = hero.getBoundingClientRect()
    /** Scene units per CSS pixel. */
    const scale = system.radius / ((Math.min(box.width, box.height) / 2) * FILL)
    camera.right = (width / 2) * scale
    camera.left = -camera.right
    camera.top = (height / 2) * scale
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    camera.position.setFromSphericalCoords(DISTANCE, Math.PI / 2 - elevation, azimuth)
    camera.lookAt(0, 0, 0)
    // Step sideways so the planet's centre lands on the centre of its spot.
    camera.translateX((width / 2 - (box.left - base.left + box.width / 2)) * scale)
    camera.translateY((box.top - base.top + box.height / 2 - height / 2) * scale)
  }
  function draw(now: number) {
    // A hidden tab or a scrolled-away hero must not make the clock jump.
    const elapsed = Math.min(0.1, (now - last) / 1000)
    last = now
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) time += elapsed * SPEED
    frame()
    system.update(camera, time)
    system.render(camera)
  }

  let turning: { x: number; y: number } | undefined
  canvas.addEventListener('pointerdown', event => {
    turning = { x: event.clientX, y: event.clientY }
    canvas.setPointerCapture(event.pointerId)
    hero.classList.add('turning')
  })
  canvas.addEventListener('pointermove', event => {
    if (!turning) return
    azimuth -= (event.clientX - turning.x) * 0.006
    elevation = THREE.MathUtils.clamp(elevation + (event.clientY - turning.y) * 0.006, -1.3, 1.3)
    turning = { x: event.clientX, y: event.clientY }
  })
  for (const type of ['pointerup', 'pointercancel'])
    canvas.addEventListener(type, () => {
      turning = undefined
      hero.classList.remove('turning')
    })

  await system.ready
  // Draw only while the hero is on screen.
  new IntersectionObserver(([entry]) => {
    last = performance.now()
    renderer.setAnimationLoop(entry.isIntersecting ? draw : null)
  }).observe(hero)
  // One frame is on the canvas before it shows.
  draw((last = performance.now()))
  hero.classList.add('live')
  document.querySelector<HTMLElement>('.live-note')!.hidden = false
  addEventListener(
    'pagehide',
    () => {
      renderer.setAnimationLoop(null)
      void system.dispose()
      renderer.dispose()
    },
    { once: true },
  )
}
