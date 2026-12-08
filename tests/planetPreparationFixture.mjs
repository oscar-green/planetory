import * as THREE from 'three'
import { configurePlanetory, createPlanetSystem, newWorld } from 'planetory'
import { AIR_TABLE_LENGTH, airOptics, airOpticsKey } from '../dist/surface/airTables.js'
import { planetBodyKey } from '../dist/generator/body.js'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const event = (target, type) => new Promise(resolve => target.addEventListener(type, resolve, { once: true }))

function setup(kind = 'giant') {
  const renderer = new THREE.WebGLRenderer()
  renderer.setSize(160, 160)
  const gl = renderer.getContext()
  const requests = []
  let terminated = 0
  configurePlanetory({
    surfaceWorker: () => ({
      postMessage(message) {
        requests.push({ worker: this, message })
      },
      terminate() {
        terminated++
      },
    }),
  })
  return {
    renderer,
    gl,
    requests,
    get terminated() {
      return terminated
    },
    build: () => createPlanetSystem(renderer, { ...newWorld(kind, 1), moons: 0 }, { quality: 'low', sky: false }),
    reply() {
      const { worker, message } = requests[0]
      const { body, air } = message
      const length = 1024 * 512 * 4
      const data = { key: planetBodyKey(body), width: 1024, height: 512, field: air ? new Uint8Array(length) : new Uint16Array(length) }
      if (air)
        Object.assign(data, {
          biomes: new Uint8Array(length),
          biomeWeights: new Uint8Array(2 * length),
          air: new Uint16Array(AIR_TABLE_LENGTH),
          airKey: airOpticsKey(airOptics(air)),
        })
      worker.onmessage({ data: { data } })
    },
    finish() {
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}

async function contextLoss(kind) {
  const host = setup(kind)
  const system = host.build()
  const status = system.ready.then(
    () => 'ready',
    error => error.message,
  )
  await pause(40)
  const extension = host.gl.getExtension('WEBGL_lose_context')
  const lost = event(host.renderer.domElement, 'webglcontextlost')
  extension.loseContext()
  await lost
  host.reply()
  await pause(50)
  const restored = event(host.renderer.domElement, 'webglcontextrestored')
  extension.restoreContext()
  await restored
  const outcome = await Promise.race([status, pause(5000).then(() => 'timeout')])
  const visible = system.planet.visible
  await system.dispose()
  host.finish()
  return { passed: outcome === 'ready' && visible, outcome, visible }
}

export const contextLossSolid = () => contextLoss('continents')
export const contextLossGas = () => contextLoss('giant')

export async function upload() {
  const host = setup('continents')
  const system = host.build()
  await pause(20)
  host.reply()
  await system.ready
  const uniforms = system.planet.material.uniforms
  const field = !!host.renderer.properties.get(uniforms.uField.value).__webglTexture
  const air = !!host.renderer.properties.get(uniforms.uAirLut.value).__webglTexture
  await system.dispose()
  host.finish()
  return { passed: field && air, field, air }
}

export async function workerFailure() {
  const host = setup()
  const system = host.build()
  const status = system.ready.then(
    () => 'ready',
    error => error.message,
  )
  await pause(20)
  host.requests[0].worker.onerror()
  host.requests[1].worker.onerror()
  const outcome = await status
  await system.dispose()
  const released = host.renderer.info.memory
  host.finish()
  return { passed: /generation failed/i.test(outcome) && host.terminated === 2 && released.textures === 0, outcome, released }
}

export async function disposeWhileCompiling() {
  const host = setup()
  const compileAsync = host.renderer.compileAsync.bind(host.renderer)
  let release
  const held = new Promise(resolve => (release = resolve))
  let entered = false
  host.renderer.compileAsync = async (...args) => {
    entered = true
    const result = await compileAsync(...args)
    await held
    return result
  }
  const system = host.build()
  const status = system.ready.then(
    () => 'ready',
    error => error.message,
  )
  let releases = 0
  system.planet.material.addEventListener('dispose', () => releases++)
  while (!entered) await pause(1)
  const disposal = system.dispose()
  const early = releases
  const outcome = await status
  release()
  await disposal
  host.finish()
  return { passed: early === 0 && releases === 1 && /cancel/i.test(outcome) && host.terminated === 1, early, releases, outcome }
}

export async function hostState() {
  const host = setup()
  const { renderer, gl } = host
  const target = new THREE.WebGLCubeRenderTarget(32)
  renderer.setRenderTarget(target, 3)
  renderer.setViewport(1, 2, 13, 14)
  renderer.setScissor(3, 4, 9, 10)
  renderer.setScissorTest(true)
  function state() {
    return [
      renderer.getRenderTarget() === target,
      renderer.getActiveCubeFace(),
      renderer.getActiveMipmapLevel(),
      renderer.getCurrentViewport(new THREE.Vector4()).toArray(),
      [...gl.getParameter(gl.VIEWPORT)],
      [...gl.getParameter(gl.SCISSOR_BOX)],
      gl.isEnabled(gl.SCISSOR_TEST),
    ]
  }
  const before = state()
  const system = host.build()
  await pause(20)
  const during = state()
  host.reply()
  await system.ready
  const after = state()
  await system.dispose()
  renderer.setRenderTarget(null)
  target.dispose()
  host.finish()
  const passed = [during, after].every(value => JSON.stringify(value) === JSON.stringify(before))
  return { passed, before, during, after }
}
