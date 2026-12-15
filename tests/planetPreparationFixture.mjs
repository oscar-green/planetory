import * as THREE from 'three'
import { configurePlanetory, createPlanetSystem, newWorld } from 'planetory'
import { AIR_TABLE_LENGTH, airOptics, airOpticsKey } from '../dist/surface/airTables.js'
import { airTextureKeys } from '../dist/surface/airScattering.js'
import { planetBodyKey } from '../dist/generator/body.js'
import { snapshotFragment, STORM_SLOTS } from '../dist/surface/weatherSim.js'
import { EMPTY_RING_TEXTURE } from '../dist/companions.js'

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
    build: (world = { ...newWorld(kind, 1), moons: 0 }) => createPlanetSystem(renderer, world, { quality: 'low', sky: false }),
    reply(index = 0) {
      const { worker, message } = requests[index]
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
  const flush = host.gl.flush.bind(host.gl)
  let flushesDuringLoss = 0
  host.gl.flush = () => {
    if (host.gl.isContextLost()) flushesDuringLoss++
    flush()
  }
  const lost = event(host.renderer.domElement, 'webglcontextlost')
  extension.loseContext()
  await lost
  const original = system.resolved.world
  if (kind === 'giant') {
    system.apply({ ...original, contrast: 0.6 })
    system.apply({ ...original, contrast: 1.4 })
  } else {
    system.apply({ ...original, colors: { ocean: '#602020' } })
    system.apply({ ...original, colors: { ocean: '#208060' } })
  }
  host.reply()
  await pause(50)
  const restored = event(host.renderer.domElement, 'webglcontextrestored')
  extension.restoreContext()
  await restored
  const outcome = await Promise.race([status, pause(5000).then(() => 'timeout')])
  const visible = system.planet.visible
  const uniforms = system.planet.material.uniforms
  const edited = kind === 'giant' ? uniforms.uGasSettings.value.z === 1.4 : uniforms.uOcean.value.getHex() === 0x208060
  system.apply(original)
  const reset = kind === 'giant' ? uniforms.uGasSettings.value.z !== 1.4 : uniforms.uOcean.value.getHex() !== 0x208060
  await system.dispose()
  host.finish()
  return {
    passed: outcome === 'ready' && visible && edited && reset && !flushesDuringLoss,
    outcome,
    visible,
    edited,
    reset,
    flushesDuringLoss,
  }
}

export const contextLossSolid = () => contextLoss('continents')
export const contextLossGas = () => contextLoss('giant')

export async function contextLossDuringSceneCompile() {
  const host = setup('continents')
  const { gl, renderer } = host
  const system = host.build()
  const outcome = system.ready.then(
    () => 'ready',
    error => error.message,
  )
  const extension = gl.getExtension('WEBGL_lose_context')
  const compileAsync = renderer.compileAsync.bind(renderer)
  let sceneCompiles = 0
  renderer.compileAsync = (object, ...args) => {
    const compiled = compileAsync(object, ...args)
    if (object === system.scene && ++sceneCompiles === 1) extension.loseContext()
    return compiled
  }
  const lost = event(renderer.domElement, 'webglcontextlost')
  while (!host.requests.length) await pause(1)
  host.reply()
  await lost
  await pause(50)
  const restored = event(renderer.domElement, 'webglcontextrestored')
  extension.restoreContext()
  await restored
  const status = await Promise.race([outcome, pause(5000).then(() => 'timeout')])
  const field = system.planet.material.uniforms.uField.value
  const uploaded = !!renderer.properties.get(field).__webglTexture
  await system.dispose()
  host.finish()
  return { passed: status === 'ready' && sceneCompiles === 2 && uploaded, status, sceneCompiles, uploaded }
}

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
  system.apply({ ...system.resolved.world, contrast: 1.4 })
  const disposal = system.dispose()
  system.apply({ ...system.resolved.world, moons: 3 })
  const moonsAfterDispose = system.moons.length
  const early = releases
  const outcome = await status
  release()
  await disposal
  host.finish()
  return {
    passed: early === 0 && releases === 1 && /cancel/i.test(outcome) && host.terminated === 1 && moonsAfterDispose === 0,
    early,
    releases,
    outcome,
    moonsAfterDispose,
  }
}

export async function disposeWithContextLost() {
  const host = setup()
  const { gl, renderer } = host
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  if (!parallel) return { passed: true, skipped: 'No parallel shader compile extension' }
  const lose = gl.getExtension('WEBGL_lose_context')
  const parameter = gl.getProgramParameter.bind(gl)
  // Hold a real pending parallel compile until loss. The context will not be restored.
  gl.getProgramParameter = (program, name) => (name === parallel.COMPLETION_STATUS_KHR ? false : parameter(program, name))
  const compileAsync = renderer.compileAsync.bind(renderer)
  renderer.compileAsync = (...args) => {
    const result = compileAsync(...args)
    if (!gl.isContextLost()) lose.loseContext()
    return result
  }
  const lost = event(renderer.domElement, 'webglcontextlost')
  const system = host.build()
  const ready = system.ready.catch(() => {})
  await lost
  const disposed = await Promise.race([system.dispose().then(() => true), pause(700).then(() => false)])
  await ready
  host.finish()
  return { passed: disposed, disposed }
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
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xff0000)
  const camera = new THREE.PerspectiveCamera()
  const system = host.build()
  let raf,
    frames = 0,
    last = performance.now(),
    maxFrameGapMs = 0,
    restoredOnEveryFrame = true
  const tick = now => {
    restoredOnEveryFrame &&= JSON.stringify(state()) === JSON.stringify(before)
    renderer.render(scene, camera)
    frames++
    maxFrameGapMs = Math.max(maxFrameGapMs, now - last)
    last = now
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  await pause(40)
  const during = state()
  host.reply()
  await system.ready
  cancelAnimationFrame(raf)
  const after = state()
  const pixel = new Uint8Array(4)
  gl.readPixels(4, 5, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  await system.dispose()
  renderer.setRenderTarget(null)
  target.dispose()
  host.finish()
  const passed =
    restoredOnEveryFrame &&
    frames > 0 &&
    pixel[0] === 255 &&
    [during, after].every(value => JSON.stringify(value) === JSON.stringify(before))
  return { passed, before, during, after, frames, maxFrameGapMs, pixel: [...pixel] }
}

export async function gasEdits() {
  const host = setup()
  const { renderer, gl } = host
  const request = window.requestAnimationFrame.bind(window)
  const render = renderer.render.bind(renderer)
  const generate = gl.generateMipmap.bind(gl)
  let frames = 0,
    lastDraw = 0,
    draws = 0,
    mips = 0
  window.requestAnimationFrame = callback => {
    frames++
    return request(callback)
  }
  renderer.render = (...args) => {
    draws++
    lastDraw = performance.now()
    return render(...args)
  }
  gl.generateMipmap = (...args) => {
    mips++
    return generate(...args)
  }
  const system = host.build()
  const original = system.resolved.world
  const deadline = performance.now() + 5000
  while (!draws && performance.now() < deadline) await pause(5)
  system.apply({ ...original, contrast: 1.35 })
  while (performance.now() - lastDraw < 150 && performance.now() < deadline) await pause(5)
  const queued = frames
  await pause(100)
  const idleFrames = frames - queued
  host.reply()
  await system.ready
  const uniforms = system.planet.material.uniforms
  // At time 0 the young origin map is the identity (no texture); the frozen map holds the baked half cycle.
  const origin = uniforms.uGasSimFrozen.value
  const camera = new THREE.OrthographicCamera(-12, 12, 12, -12, 1, 100)
  camera.position.z = 50
  camera.updateMatrixWorld()
  system.update(camera, 0)
  renderer.render(system.scene, camera)
  const bakedDay = renderer.domElement.toDataURL()
  const textureCount = renderer.info.memory.textures
  const bakedMips = mips
  system.apply({ ...original, colors: { band1: '#ff00aa' } })
  system.apply({ ...original, colors: { band1: '#00ffaa' } })
  renderer.render(system.scene, camera)
  const reused = uniforms.uGasSimFrozen.value === origin && uniforms.uOrigin.value === null
  const mipUpdates = mips - bakedMips
  const unchanged = renderer.info.memory.textures === textureCount
  const retainedMiB = (origin.image.width * origin.image.height * 16) / 2 ** 20
  const fresh = host.build({ ...original, contrast: 1.35 })
  await pause(0)
  host.reply(1)
  await fresh.ready
  fresh.update(camera, 0)
  renderer.render(fresh.scene, camera)
  const matchedMidBake = renderer.domElement.toDataURL() === bakedDay
  await fresh.dispose()
  await system.dispose()
  host.finish()
  return {
    passed: draws > 10 && idleFrames <= 1 && reused && unchanged && mipUpdates === 1 && retainedMiB === 8 && matchedMidBake,
    idleFrames,
    matchedMidBake,
    reused,
    unchanged,
    mipUpdates,
    retainedMiB,
  }
}

export async function airEdits() {
  const host = setup('continents')
  const system = host.build()
  await pause(20)
  host.reply()
  await system.ready
  const uniforms = system.planet.material.uniforms
  const original = system.resolved.world
  const packed = new Uint16Array(AIR_TABLE_LENGTH)
  const sample = () => ({ table: uniforms.uAirLut.value, density: uniforms.uAirDensity.value })
  const shown = sample()
  const apply = density => system.apply({ ...original, airDensity: density })
  const respond = async index => {
    const { worker, message } = host.requests[index]
    worker.onmessage({ data: { data: { key: airOpticsKey(airOptics(message.air)), tables: packed } } })
    await Promise.resolve()
    await Promise.resolve()
  }
  apply(1.11)
  await Promise.resolve()
  const before = host.requests.length
  for (let i = 0; i < 300; i++) apply(i / 200)
  const oneInFlight = host.requests.length === before
  await respond(1)
  const staleDropped = sample().table === shown.table && sample().density === shown.density
  await respond(2)
  const latest = sample().density === 299 / 200 && sample().table !== shown.table
  let maxLeases = 0
  for (let i = 0; i < 200; i++) {
    apply(0.01 + i / 200)
    await Promise.resolve()
    await respond(host.requests.length - 1)
    host.renderer.initTexture(sample().table)
    maxLeases = Math.max(maxLeases, airTextureKeys().length)
  }
  const beforeFailure = sample()
  apply(2.4)
  await Promise.resolve()
  host.requests.at(-1).worker.onerror()
  host.requests.at(-1).worker.onerror()
  await Promise.resolve()
  const failureKeptAir = sample().table === beforeFailure.table && sample().density === beforeFailure.density
  apply(2.1)
  await Promise.resolve()
  const worker = host.requests.at(-1).worker
  await system.dispose()
  // The draw before ready uploads the ringless worlds' shared 1×1 placeholder; it belongs to no system.
  const shared = host.renderer.properties.get(EMPTY_RING_TEXTURE).__webglTexture ? 1 : 0
  const released = airTextureKeys().length === 0 && worker.onmessage === null && host.renderer.info.memory.textures === shared
  host.finish()
  return {
    passed: oneInFlight && staleDropped && latest && maxLeases === 1 && failureKeptAir && released,
    oneInFlight,
    staleDropped,
    latest,
    maxLeases,
    failureKeptAir,
    released,
  }
}

// Sample the actual weather shader across the edge of a fading storm.
// Another storm underneath makes a discontinuity in the blend visible.
export function stormSeam() {
  const renderer = new THREE.WebGLRenderer()
  const target = new THREE.WebGLRenderTarget(128, 1)
  const storms = Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4(0, 1, 0, 0))
  const life = Array.from({ length: STORM_SLOTS }, () => new THREE.Vector4(0, 0.4, 0.4, 0))
  const carry = Array.from({ length: 2 * STORM_SLOTS }, () => new THREE.Vector4())
  storms[0].set(1, 0, 0, 0.15)
  storms[1].set(Math.cos(0.65), Math.sin(0.65), 0, 0.16)
  carry[0].w = 0.1
  carry[1].w = 0.85
  const material = new THREE.ShaderMaterial({
    uniforms: { uStorms: { value: storms }, uStormCarry: { value: carry }, uStormLife: { value: life } },
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      #define main bakeWeather
      ${snapshotFragment}
      #undef main
      void main(){
        float angle=gl_FragCoord.x/128.;
        vec3 w=vec3(cos(angle),sin(angle),0.);
        float weight=dissolving(w);
        vec3 origin=mix(stormTrace(w,0,false),stormTrace(w,0,true),weight);
        gl_FragColor=vec4(weight,0.5+origin.z,0.,1.);
      }`,
    depthTest: false,
  })
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const pixels = new Uint8Array(128 * 4)
  try {
    renderer.setRenderTarget(target)
    renderer.render(quad, camera)
    renderer.readRenderTargetPixels(target, 0, 0, 128, 1, pixels)
    let jump = 0
    for (let i = 4; i < pixels.length; i += 4) jump = Math.max(jump, Math.abs(pixels[i] - pixels[i - 4]))
    const smoothEdge = pixels[0] < 40 && pixels.at(-4) > 200 && jump < 16
    // Start the second storm's fade while the first is still dissolving.
    carry[1].w = 1
    renderer.render(quad, camera)
    renderer.readRenderTargetPixels(target, 0, 0, 128, 1, pixels)
    const before = pixels.slice()
    carry[1].w = 0.99999
    renderer.render(quad, camera)
    renderer.readRenderTargetPixels(target, 0, 0, 128, 1, pixels)
    let pop = 0
    for (let i = 1; i < pixels.length; i += 4) pop = Math.max(pop, Math.abs(pixels[i] - before[i]))
    return { passed: smoothEdge && pop < 3, jump, pop }
  } finally {
    quad.geometry.dispose()
    material.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
