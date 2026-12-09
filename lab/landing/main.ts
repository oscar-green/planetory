// The landing page's planet: the package itself, drawing one world behind the headline.
import * as THREE from 'three'
import { createPlanetSystem, type WorldDescription } from 'planetory'

const WORLD: WorldDescription = { kind: 'continents', style: 'lit', seed: 7, cloudCover: 0.4, moons: 1 }
/** Clock seconds per real second: a day is 2400 clock seconds, so the planet turns once in four minutes. */
const SPEED = 10
/** The planet's radius as a share of half the smaller side of `.hero-planet`. */
const FILL = 0.92

const hero = document.querySelector<HTMLElement>('.hero')!
/** Where the page's layout wants the planet; the canvas itself fills the hero. */
const spot = document.querySelector<HTMLElement>('.hero-planet')!

const copy = document.querySelector<HTMLButtonElement>('#copy')!
if (navigator.clipboard) {
  copy.hidden = false
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText('npm install planetory three')
    copy.textContent = 'Copied'
    setTimeout(() => (copy.textContent = 'Copy'), 1600)
  })
}

// Without WebGL the page keeps its headline and pictures.
start().catch(error => console.warn('Planetory could not draw the live planet.', error))

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(2, devicePixelRatio))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  const canvas = renderer.domElement
  hero.prepend(canvas)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 4000)
  const system = createPlanetSystem(renderer, WORLD)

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
    const radius = (Math.min(box.width, box.height) / 2) * FILL
    const distance = (system.radius * height) / (2 * radius * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    camera.aspect = width / height
    // Shift the picture so the planet's centre lands on the centre of its spot.
    camera.setViewOffset(
      width,
      height,
      width / 2 - (box.left - base.left + box.width / 2),
      height / 2 - (box.top - base.top + box.height / 2),
      width,
      height,
    )
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation, azimuth)
    camera.lookAt(0, 0, 0)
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
