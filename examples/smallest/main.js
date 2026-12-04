import { createPlanetSystem } from 'planetory'
import { camera, renderer } from './renderer.js'

const system = createPlanetSystem(renderer, { kind: 'islands', seed: 42 })
camera.position.set(0, 0, system.radius * 3.5)

await system.ready
renderer.setAnimationLoop(time => {
  system.update(camera, time / 1000)
  system.render(camera)
})

// Below: only for this repository's example page and its tests.
document.querySelector('#status')?.replaceChildren('Ready')
addEventListener(
  'pagehide',
  () => {
    renderer.setAnimationLoop(null)
    void system.dispose()
    renderer.dispose()
  },
  { once: true },
)
