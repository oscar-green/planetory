// Development switches are not part of the package: the lab reads them from the build `planetory` resolves to.
import { configureDevelopment } from '../../dist/runtime.js'
import * as THREE from 'three'
import { createPlanetSystem, type PlanetSystem, type WorldDescription } from 'planetory'
import { FRAMINGS, readQuality, type Framing } from './settings.js'
import type { Orientation } from './orientation.js'

configureDevelopment(name => new URLSearchParams(location.search).get(name) ?? undefined)

/** What the controls send: the whole world and the live view. Construction settings are in this frame's address. */
export type FrameMessage = {
  source: 'planet-viewer-controls'
  world: WorldDescription
  view: Framing
  orientation: Orientation
  zoom: number
  time: number
  revision: number
  present: boolean
  /**
   * The in-place build this frame should show. A number above any it has
   * started prepares this world on the same renderer; any other number
   * cancels a build in progress. The frame's first planet is build 0.
   */
  build: number
}

const address = new URLSearchParams(location.search)
const quality = readQuality(address)
// The default Lab draws the planet offscreen. Canvas MSAA smooths only
// the stars. Keep it on low-DPI screens and for direct-to-canvas experiments.
const antialias = quality === 'max' || devicePixelRatio < 1.5 || Number(address.get('p.skyDensity')) > 1
const renderer = new THREE.WebGLRenderer({ antialias, preserveDrawingBuffer: true })
// Count all passes in a displayed frame, including nested weather draws.
renderer.info.autoReset = false
// Supersample on standard-density screens. The library leaves this choice to its host.
renderer.setPixelRatio(quality === 'max' ? Math.max(2, devicePixelRatio) : Math.min(2, devicePixelRatio))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMappingExposure = 1.05
renderer.toneMapping = THREE.ACESFilmicToneMapping
document.body.append(renderer.domElement)
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000)
/** How far the camera stands from what it looks at; an orthographic view looks the same from any distance. */
const DISTANCE = 1000
const target = new THREE.Vector3(),
  offset = new THREE.Vector3()

let system: PlanetSystem | undefined,
  appliedWorld = '',
  /** The next planet, prepared while `system` stays on screen untouched. */
  candidate: { system: PlanetSystem; build: number } | undefined,
  live: FrameMessage | undefined,
  newestBuild = 0,
  ready = false,
  disposed = false,
  prepMs = 0,
  memory = 0
const started = performance.now()
const post = (value: object) => parent.postMessage({ source: 'planet-viewer-frame', ...value }, location.origin)

window.addEventListener('planet-viewer-cancel-build', event => {
  const build = (event as CustomEvent<number>).detail
  // The message starting this build may still be queued.
  newestBuild = Math.max(newestBuild, build)
  if (candidate?.build === build) {
    void candidate.system.dispose()
    candidate = undefined
  }
})

window.addEventListener('message', (event: MessageEvent<FrameMessage>) => {
  if (event.source !== parent || event.origin !== location.origin || event.data?.source !== 'planet-viewer-controls') return
  live = event.data
  const world = shown(live)
  if (!system) {
    void prepare(world)
    return
  }
  if (candidate && candidate.build !== live.build) {
    void candidate.system.dispose()
    candidate = undefined
  }
  if (live.build > newestBuild) {
    newestBuild = live.build
    void prepare(world, live.build)
  }
  // The initial build picks up the latest message before its first draw.
  if (!ready || disposed) return
  // postMessage clones the world even for clock and camera changes. Reapplying
  // it would invalidate the temporal history and any live palette every frame.
  const key = JSON.stringify(world)
  if (key !== appliedWorld && system.canApply(world)) {
    system.apply(world)
    appliedWorld = key
    showCompanions()
  }
  if (live.present) {
    draw()
    post({ presented: live.revision })
  }
})
post({ loaded: true })

/** The night framing lights the planet from behind; every other framing keeps the world's sun. */
function shown(message: FrameMessage): WorldDescription {
  return message.view === 'night' && message.world.kind !== 'star' ? { ...message.world, sunAzimuth: 160, sunElevation: 8 } : message.world
}

/** What the frame shows, for checks: built moons and ring bands. */
function showCompanions() {
  if (!system) return
  document.body.dataset.moons = String(system.moons.length)
  document.body.dataset.ringBands = String(system.ring ? system.resolved.rings.length : 0)
}

let reportedRadius = 0
/**
 * Orthographic framing around the planet, or around its first moon. The
 * orientation is the turn the world appears to make on screen; the camera
 * makes the opposite turn around the world, which stays put under its sun and stars.
 */
function frame(system: PlanetSystem, live: FrameMessage) {
  const width = innerWidth,
    height = innerHeight
  if (renderer.domElement.clientWidth !== width || renderer.domElement.clientHeight !== height) renderer.setSize(width, height)
  const framing = FRAMINGS[live.view],
    aspect = width / height
  let half = system.radius / Math.max(framing.fill, 0.01)
  camera.quaternion.set(...live.orientation).invert()
  // The framing's centre is in the view's own right and up.
  target.set(framing.centre[0] * system.radius, framing.centre[1] * system.radius, 0).applyQuaternion(camera.quaternion)
  const moon = live.view === 'moon' ? system.moons[0] : undefined
  if (live.view === 'moon' && !moon) half = system.radius / FRAMINGS.wide.fill
  if (moon && moon.geometry instanceof THREE.SphereGeometry) {
    moon.getWorldPosition(target)
    half = moon.geometry.parameters.radius * 2.4
  }
  half /= live.zoom
  camera.left = -half * aspect
  camera.right = half * aspect
  camera.top = half
  camera.bottom = -half
  camera.position.copy(target).add(offset.set(0, 0, DISTANCE).applyQuaternion(camera.quaternion))
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return (system.radius / half) * (height / 2)
}

function draw(rendered = system) {
  if (!rendered || !live) return
  // Only a camera following a moon needs its position before framing.
  if (live.view === 'moon' && rendered.moons.length) rendered.update(camera, live.time)
  const radius = frame(rendered, live)
  rendered.update(camera, live.time)
  rendered.render(camera)
  if (Math.abs(radius - reportedRadius) > 0.01) {
    reportedRadius = radius
    post({ disc: { radius, zoom: live.zoom } })
  }
}

/** Retained material textures, deduplicated; excludes driver copies, depth and glow targets. */
function textureBytes(scene: THREE.Scene) {
  const textures = new Set<THREE.Texture>()
  const visit = (value: unknown) => {
    if (value instanceof THREE.Texture) textures.add(value)
    else if (Array.isArray(value)) value.forEach(visit)
  }
  scene.traverse(object => {
    if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.Points)) return
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      Object.values(material).forEach(visit)
      if (material instanceof THREE.ShaderMaterial) Object.values(material.uniforms).forEach(u => visit(u.value))
    }
  })
  let bytes = 0
  for (const texture of textures) {
    const images = Array.isArray(texture.image) ? texture.image : [texture.image]
    for (const image of images) {
      if (!image) continue
      const channels = texture.format === THREE.RedFormat ? 1 : texture.format === THREE.RGFormat ? 2 : 4
      const size = texture.type === THREE.FloatType ? 4 : texture.type === THREE.HalfFloatType ? 2 : 1
      bytes += (image.width ?? 1) * (image.height ?? 1) * (image.depth ?? 1) * channels * size * (texture.generateMipmaps ? 4 / 3 : 1)
    }
  }
  return bytes
}

/**
 * Builds the frame's first planet, or a later one on the same renderer: the
 * shaders, workers and caches stay warm. A later one swaps in once ready,
 * at the newest live view, unless a newer message cancelled it.
 */
async function prepare(world: WorldDescription, build = 0) {
  const begun = build ? performance.now() : started
  let next: PlanetSystem | undefined
  const current = () => !disposed && (!build || (next ? candidate?.system === next : newestBuild === build))
  try {
    next = createPlanetSystem(renderer, world, { quality, sky: address.get('sky') !== '0', initialTime: live?.time ?? 0 })
    if (build) candidate = { system: next, build }
    else system = next
    await next.ready
    // Browser checks hold a finished build here to see the old planet stay as it was.
    if (build) await (window as { holdSwap?: PromiseLike<unknown> }).holdSwap
    if (!current()) return
    const latest = live ? shown(live) : world
    const currentWorld = next.canApply(latest) ? latest : world
    if (JSON.stringify(currentWorld) !== JSON.stringify(world)) next.apply(currentWorld)
    draw(next)
    const old = build ? system : undefined
    system = next
    appliedWorld = JSON.stringify(currentWorld)
    candidate = undefined
    void old?.dispose()
    prepMs = performance.now() - begun
    memory = textureBytes(next.scene)
    ready = true
    showCompanions()
    reportAt = performance.now()
    previousFrame = 0
    frameCount = samples.length = intervals.length = 0
    document.body.dataset.ready = 'true'
    post({ ready: true, build, prepMs, grade: next.resolved.style.grade })
  } catch (error) {
    if (!current()) return
    if (build) {
      candidate = undefined
      // Restore the old picture if the candidate cleared the canvas before throwing.
      try {
        draw()
      } catch {
        // Report the original error if the renderer itself is failing.
      }
    } else document.body.dataset.ready = 'error'
    void next?.dispose()
    post({ build, error: error instanceof Error ? error.message : String(error) })
  }
}

const gl = renderer.getContext() as WebGL2RenderingContext,
  timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
const pending: WebGLQuery[] = [],
  samples: number[] = [],
  intervals: number[] = []
let frameCount = 0,
  previousFrame = 0,
  reportAt = performance.now(),
  raf = 0
function animate(now: number) {
  if (disposed) return
  if (ready) {
    if (previousFrame) intervals.push(now - previousFrame)
    previousFrame = now
    renderer.info.reset()
    const query = timer && pending.length < 6 ? gl.createQuery() : null
    if (query && timer) gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
    draw()
    if (query && timer) {
      gl.endQuery(timer.TIME_ELAPSED_EXT)
      pending.push(query)
    }
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = pending.shift()!
      if (timer && !gl.getParameter(timer.GPU_DISJOINT_EXT)) samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
      gl.deleteQuery(query)
    }
    frameCount++
    if (now - reportAt > 1000) {
      samples.sort((a, b) => a - b)
      intervals.sort((a, b) => a - b)
      post({
        metrics: {
          fps: (frameCount * 1000) / (now - reportAt),
          gpu: samples.length ? samples[samples.length >> 1] : null,
          p95: intervals[Math.ceil(intervals.length * 0.95) - 1],
          draws: renderer.info.render.calls,
          prepMs,
          memory,
        },
      })
      samples.length = intervals.length = 0
      frameCount = 0
      reportAt = now
    }
  }
  raf = requestAnimationFrame(animate)
}
raf = requestAnimationFrame(animate)
function dispose() {
  if (disposed) return
  disposed = true
  cancelAnimationFrame(raf)
  pending.forEach(q => gl.deleteQuery(q))
  void candidate?.system.dispose()
  void system?.dispose()
  renderer.dispose()
  renderer.forceContextLoss()
}
window.addEventListener('pagehide', dispose, { once: true })
window.addEventListener('planet-viewer-dispose', dispose, { once: true })

/** Lab diagnostics can inspect one rendered frame without advancing its camera or clock. */
export function inspectFrame() {
  if (!ready || !system || !live) throw new Error('Viewer is not ready')
  return { renderer, camera, system, zoom: live.zoom, time: live.time }
}
