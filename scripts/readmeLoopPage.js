// The page side of scripts/readmeLoop.mjs: one planet, turned by hand so the last frame meets the first.
import * as THREE from 'three'
import { createPlanetSystem } from 'planetory'

/** The landing page's planet, without its moon: a moon would stand still while the planet turns. */
const WORLD = { kind: 'continents', style: 'lit', seed: 7, cloudCover: 0.4 }
/** The tilt of the axis toward the viewer's right, in radians. */
const TILT = 0.3

/** Fills the window with the planet. Returns a function that draws frame `index` of `count`. */
export async function createLoop(count) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  // Twice the page's pixels: the screenshot scales it down, which smooths coasts and clouds.
  renderer.setPixelRatio(2)
  renderer.setSize(innerWidth, innerHeight)
  document.body.replaceChildren(renderer.domElement)
  document.body.style.cssText = 'margin:0;overflow:hidden;background:#000'
  const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 4000)
  // The clock stands still and the planet turns under a fixed sun, so day, dusk and city lights pass by and the turn closes exactly.
  const orientation = new THREE.Quaternion()
  const system = createPlanetSystem(renderer, WORLD, { quality: 'high', sun: new THREE.Vector3(1, 0.25, 0.12).normalize(), orientation })
  camera.position.set(0, 0, system.radius * 4.6)
  await system.ready
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -TILT)
  const spin = new THREE.Quaternion()
  const axis = new THREE.Vector3(0, 1, 0)
  return async index => {
    orientation.copy(tilt).multiply(spin.setFromAxisAngle(axis, (index / count) * Math.PI * 2))
    system.update(camera, 0)
    system.render(camera)
    // Two frames later the picture is on screen for the screenshot.
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
  }
}
