// Shared page plumbing. The smallest example spells this out without a helper.
import * as THREE from 'three'
import { createPlanetSystem } from 'planetory'

export async function show(world, options = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  document.body.append(renderer.domElement)
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000)
  let system,
    pending,
    revision = 0,
    closed = false
  const frameTimes = []
  let previous = 0
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  resize()
  addEventListener('resize', resize)
  const host = {
    renderer,
    camera,
    beforeDraw: () => {},
    draw: undefined,
    get system() {
      return system
    },
    get frameTimes() {
      return [...frameTimes]
    },
    async replace(next, nextOptions = options) {
      const ticket = ++revision
      if (pending) void pending.dispose()
      const candidate = createPlanetSystem(renderer, next, { quality: 'medium', ...nextOptions })
      pending = candidate
      const started = performance.now()
      document.querySelector('#status').textContent = system ? 'Preparing; previous planet stays visible…' : 'Preparing planet…'
      try {
        await candidate.ready
        if (closed || ticket !== revision) {
          void candidate.dispose()
          return
        }
        const old = system
        system = candidate
        pending = undefined
        camera.position.set(0, 0, system.radius * (next.rings?.length ? 7 : 3.5))
        camera.lookAt(0, 0, 0)
        frameTimes.length = 0
        previous = 0
        if (old) void old.dispose()
        const readyMs = performance.now() - started
        document.querySelector('#status').textContent = 'Ready'
        document.body.dataset.seed = String(next.seed)
        document.body.dataset.readyMs = readyMs.toFixed(1)
        return readyMs
      } catch (error) {
        void candidate.dispose()
        if (ticket === revision && !closed) {
          pending = undefined
          document.querySelector('#status').textContent = String(error)
          throw error
        }
      }
    },
    dispose() {
      closed = true
      revision++
      renderer.setAnimationLoop(null)
      removeEventListener('resize', resize)
      void pending?.dispose()
      void system?.dispose()
      renderer.dispose()
    },
  }
  renderer.setAnimationLoop(time => {
    if (!system) return
    if (previous) {
      frameTimes.push(time - previous)
      if (frameTimes.length > 120) frameTimes.shift()
    }
    previous = time
    system.update(camera, time / 1000)
    host.beforeDraw(time / 1000)
    if (host.draw) host.draw()
    else system.render(camera)
  })
  addEventListener('pagehide', () => host.dispose(), { once: true })
  await host.replace(world)
  return host
}
