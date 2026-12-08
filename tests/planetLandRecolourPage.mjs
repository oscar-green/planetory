import * as THREE from 'three'
import { createPlanetSystem, newWorld, resolveWorld } from '../src/index.ts'
import { generateSurfaceField } from '../src/generator/index.ts'
import { configureDevelopment } from '../src/runtime.ts'

export function setup(kind, seed) {
  // Isolate land recolouring from periodic weather draws into their own targets.
  configureDevelopment(name => (name === 'planetOff' ? 'weather' : undefined))
  const world = { ...newWorld(kind, seed), moons: 0, rings: [] }
  const next = {
    ...world,
    colors: {
      snow: '#ffc0e8',
      tundra: '#44807e',
      rock: '#5f356c',
      desert: '#cf8827',
      grass: '#8cab37',
      forest: '#1737b8',
      jungle: '#794936',
    },
  }
  const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, antialias: true })
  renderer.setSize(300, 300)
  document.body.style.margin = '0'
  document.body.append(renderer.domElement)
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000)
  const sun = new THREE.Vector3()
  const make = input => createPlanetSystem(renderer, input, { quality: 'low', sky: false, sun })
  const live = make(world)
  const aim = night => {
    camera.position.set(0, live.radius * 1.5, live.radius * 3.2)
    camera.lookAt(0, 0, 0)
    sun
      .copy(camera.position)
      .normalize()
      .multiplyScalar(night ? -1 : 1)
  }
  const draw = (system, night, target = null) => {
    aim(night)
    system.update(camera, 230)
    renderer.setRenderTarget(target)
    renderer.render(system.scene, camera)
  }
  return { world, next, renderer, camera, live, make, draw }
}

export function checkHost({ renderer, live, next, draw, camera }) {
  const hostTarget = new THREE.WebGLRenderTarget(128, 128)
  const gl = renderer.getContext()
  const state = () => ({
    target: renderer.getRenderTarget() === hostTarget,
    viewport: [...gl.getParameter(gl.VIEWPORT)],
    scissor: [...gl.getParameter(gl.SCISSOR_BOX)],
    scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
  })
  // Only set the overrides after binding, as a host using an atlas would.
  draw(live, false, hostTarget)
  renderer.setViewport(7, 9, 64, 51)
  renderer.setScissor(8, 10, 59, 40)
  renderer.setScissorTest(true)
  const before = state()
  live.apply(next)
  let paletteTarget
  const setTarget = renderer.setRenderTarget
  renderer.setRenderTarget = (...args) => {
    if (args[0] !== hostTarget) paletteTarget = args[0]
    return setTarget(...args)
  }
  try {
    renderer.render(live.scene, camera)
  } finally {
    renderer.setRenderTarget = setTarget
  }
  const after = state()
  const recoloured = live.planet.material.uniforms.uBiomes.value.isRenderTargetTexture
  renderer.setScissorTest(false)
  renderer.setRenderTarget(null)
  renderer.setViewport(0, 0, 300, 300)
  hostTarget.dispose()
  const pixels = new Uint8Array(paletteTarget.width * paletteTarget.height * 4)
  renderer.readRenderTargetPixels(paletteTarget, 0, 0, paletteTarget.width, paletteTarget.height, pixels)
  return { before, after, recoloured, pixels }
}

export async function restoreDuringEdit({ renderer, live, next }) {
  const wait = name =>
    new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${name}`)), 5000)
      renderer.domElement.addEventListener(
        name,
        () => {
          clearTimeout(timeout)
          resolve()
        },
        { once: true },
      )
    })
  const lost = wait('webglcontextlost')
  renderer.forceContextLoss()
  await lost
  live.apply(next)
  // Allow the loss event to finish dispatching before asking WebGL to restore.
  await new Promise(resolve => setTimeout(resolve, 0))
  const restored = wait('webglcontextrestored')
  renderer.forceContextRestore()
  await restored
}

export async function checkRebuild({ live, next, make, draw }) {
  live.apply(next)
  draw(live, false)
  const edited = { ...next, seed: next.seed + 1 }
  if (live.canApply(edited)) throw new Error('Seed change must rebuild')
  const rebuilt = make(edited)
  try {
    await rebuilt.ready
    draw(rebuilt, false)
    const texture = rebuilt.planet.material.uniforms.uBiomes.value
    const expected = generateSurfaceField(resolveWorld(edited).body).biomes
    if (!texture.isDataTexture || !expected.every((byte, i) => byte === texture.image.data[i]))
      throw new Error('Rebuild retained stale biome bytes')
  } finally {
    await rebuilt.dispose()
  }
}
