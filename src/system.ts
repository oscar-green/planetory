import * as THREE from 'three'
import { isStarBody, isGasBody, type PlanetBody } from './generator/body.js'
import { acquirePlanetPixels } from './preload.js'
import { lookMultiplier } from './surface/lookTuning.js'
import { createStarView } from './surface/star.js'
import { createSurfaceView, type SurfaceQuality } from './surface/view.js'
import { updateColours, type PlanetStyle } from './surface/style.js'
import { seedFor } from './generator/noise.js'
import {
  createBandedRing,
  createMoon,
  createVicinityShadows,
  EMPTY_RING_TEXTURE,
  PLANET_MOON_SALT,
  PLANET_RING_SALT,
  RING_BACKLIGHT,
  seededRandom,
  SKY_LIGHT,
  SUN_LIGHT,
  VICINITY_SHADOW_GLSL,
  type Moon,
} from './companions.js'
import { createCelestialGlow } from './glow.js'
import { compileForTarget, drawAhead } from './shaderPreparation.js'
import { resolveWorld, type ResolvedWorld } from './resolve.js'
import { createStarSky, planetCoversSky } from './sky.js'
import { prepareLookMaps } from './tuning.js'
import { COLOR_FIELDS, NUMBER_FIELDS, parseWorld, type WorldDescription } from './world.js'

/** The planet's sphere radius in scene units, before its presentation scale. */
export const PLANET_RADIUS = 10
/** Sky pixels per CSS pixel on each quality, for each viewport. */
const SKY_DENSITY: Record<Exclude<SurfaceQuality, 'max'>, number> = { low: 0.6, medium: 0.75, high: 0.9 }

/** Options for `createPlanetSystem`. All are optional. */
export type PlanetSystemOptions = {
  /** Detail and cost: 'low', 'medium', 'high' or 'max'. Defaults to 'medium'. A different quality needs a new system. */
  quality?: SurfaceQuality
  /**
   * Clock time in seconds for the first visible update, finite and defaulting to 0.
   * ready prepares solid weather at this time and ahead of it in yielded steps.
   * Use the same clock in update; gas weather is also prepared for this time.
   */
  initialTime?: number
  /** Saved geography, validated and matched to the world's solid/gas type. World palette overrides still apply. */
  body?: PlanetBody
  /** Planet-local to system-frame orientation, read each update instead of the world's axis and spin. Keep and mutate this quaternion. */
  orientation?: THREE.Quaternion
  /** Ring and moon orbital plane normal in system space, read each update. Must be finite and nonzero. Tilts the world's equator onto this plane, preserving its orbital phase reference. */
  companionPlane?: THREE.Vector3
  /** Analytic companion shadows and material patches. Defaults to true; false gives moons and rings stock materials lit by the host. */
  shadows?: boolean
  /** Background stars in `render`. On unless false. Background stars are never part of `scene`. */
  sky?: boolean
  /**
   * A direction toward your own sun, in world space. The system reads it on
   * every update, in place of the world's sunAzimuth and sunElevation: keep the
   * vector and change it as your sun or the planet moves.
   */
  sun?: THREE.Vector3
}

/** Construction inputs, excluding fields implemented by live uniforms or companions. */
function preparationKey(input: WorldDescription): string {
  const world = { ...parseWorld(input) }
  for (const field of NUMBER_FIELDS) if (field.live) delete world[field.key]
  if (world.kind === 'star') delete world.style
  delete world.rings
  world.colors = Object.fromEntries(
    Object.entries(world.colors ?? {}).filter(([key]) => !COLOR_FIELDS.find(field => field.key === key)!.live),
  )
  return JSON.stringify(world)
}

/** Development tuning multipliers that change what the generator is asked for. */
function tuned(resolved: ResolvedWorld): ResolvedWorld {
  const body = resolved.body
  if (isStarBody(body)) return resolved
  const tunedBody: PlanetBody = isGasBody(body)
    ? { ...body, contrast: Math.min(1.5, Math.max(0.5, body.contrast * lookMultiplier('gasContrast'))) }
    : { ...body, clouds: { ...body.clouds, coverage: Math.min(1, body.clouds.coverage * lookMultiplier('cloudCover')) } }
  const style = resolved.style
  return {
    ...resolved,
    body: tunedBody,
    style: { ...style, air: { ...style.air, density: style.air.density * lookMultiplier('airDensity') } },
  }
}

/** Uniform values a live edit may change without preparing the planet again. */
function liveUniforms(uniforms: Record<string, THREE.IUniform>, style: PlanetStyle) {
  const set = (name: string, value: number) => {
    if (uniforms[name]) uniforms[name].value = value
  }
  set('uDust', style.look.dust)
  set('uGlacial', style.look.glacial)
  set('uVegetation', style.look.vegetation)
  set('uDesert', style.look.desert)
  set('uLava', style.night.lava)
  set('uLightning', style.night.lightning)
  set('uAurora', style.night.aurora)
  set('uCities', style.night.cities)
  set('uCityClustering', style.night.clustering)
  if (uniforms.uShallowGlow) uniforms.uShallowGlow.value.set(...style.night.shallows, style.night.shallowsStrength)
  if (uniforms.uCloudTint) uniforms.uCloudTint.value.set(...style.look.cloudTint).multiplyScalar(lookMultiplier('cloudBrightness'))
  if (uniforms.uGasLook) uniforms.uGasLook.value.set(style.gas.turbulence, style.gas.ice, style.gas.thermal)
  updateColours(uniforms, style)
}

/** Grade multipliers apply once, over the style's own grade. */
function tuneGrade(uniforms: Record<string, THREE.IUniform>) {
  if (uniforms.uGradeLand) {
    const g = uniforms.uGradeLand.value as THREE.Vector4
    g.x *= lookMultiplier('saturation')
    g.y *= lookMultiplier('landContrast')
    g.z *= lookMultiplier('olive')
    g.w *= lookMultiplier('exposure')
  }
  if (uniforms.uGradeOcean) {
    const g = uniforms.uGradeOcean.value as THREE.Vector2
    g.x *= lookMultiplier('oceanLightness')
    g.y *= lookMultiplier('oceanSaturation')
  }
  if (uniforms.uGradeExtra) uniforms.uGradeExtra.value.x *= lookMultiplier('coldShadow')
}

/** What createPlanetSystem returns: the three.js objects of one world and the calls that drive it. */
export type PlanetSystem = {
  /**
   * The star or planet and its surroundings, centred on its own origin. Add it
   * to your scene, then move, turn and scale it like any object; keep the scale
   * the same on every axis. It holds no lights or background sky.
   */
  scene: THREE.Scene
  /** Opaque globe and bloom occluder. Hosts may enable additional render layers on it. */
  planet: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  /** The body's radius in `scene`'s own units, before any scale you give it. */
  radius: number
  /** Opaque moon meshes and bloom occluders; hosts may enable additional render layers. Setting visible=false also disables their analytic shadows on the next update. */
  readonly moons: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>[]
  /** The ring, one annulus carrying every band, or undefined without rings. visible=false also disables its analytic shadow on the next update. */
  readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial> | undefined
  /** The world as built or last applied, with every default filled in. */
  readonly resolved: ResolvedWorld
  /** Resolves once CPU textures are uploaded, weather/gas is prepared for initialTime, and scene programs are compiled and drawn ahead for canvas output. Custom host outputs may still need warming; see the scene guide. Rejects if disposed first. */
  ready: Promise<void>
  /**
   * Whether apply(next) can show this world without a new system: true when
   * only live fields differ from the built world. Validates next. Conservative:
   * setting a field that needs a rebuild to its default value still asks for one.
   */
  canApply(next: WorldDescription): boolean
  /**
   * Show a world that canApply accepts: colours, light, air, clouds, moons and rings change in place.
   * A new spin speed keeps the planet's current turn and changes only how fast it turns from here.
   * A new air colour or density settles a moment later, once a worker has built its scattering tables.
   */
  apply(next: WorldDescription): void
  /** Pose and light the system for a camera and a clock time in seconds. Call before every draw. */
  update(camera: THREE.Camera, time: number): void
  /**
   * Draw the system alone with a background sky and bloom. Clears its
   * destination, so it is not an overlay. To mix in your own objects, add
   * `scene` to your scene and render that instead.
   */
  render(camera: THREE.Camera, target?: THREE.WebGLRenderTarget | null): void
  /** Cancel pending work and free everything the system created. Stop drawing it first. */
  dispose(): Promise<void>
}

/**
 * A self-luminous star or a planet with its air, clouds, moons and rings, built
 * from a world description on a caller's renderer. Pass options.body to pin saved
 * geography under that world's look, or pass a body as the second argument for
 * its plain family/palette look. The caller owns the camera and the clock.
 *
 * Await `ready`, then each frame call `update(camera, seconds)` followed by
 * either `render(camera)` or your own `renderer.render` of a scene that
 * contains `system.scene`. Call `dispose()` when done.
 */
export function createPlanetSystem(
  renderer: THREE.WebGLRenderer,
  world: WorldDescription | PlanetBody,
  options: PlanetSystemOptions = {},
): PlanetSystem {
  const quality = options.quality ?? 'medium'
  const initialTime = options.initialTime ?? 0
  if (!Number.isFinite(initialTime)) throw new RangeError('initialTime must be finite seconds')
  const savedBody =
    options.body ?? (world && typeof world === 'object' && ('schemaVersion' in world || 'schema' in world) ? world : undefined)
  const resolve = (input: WorldDescription | PlanetBody) => {
    const value = resolveWorld(input, savedBody)
    const result = tuned(value)
    return savedBody ? { ...result, body: value.body } : result
  }
  let resolved = resolve(world)
  const builtPreparation = preparationKey(resolved.world)
  const { body } = resolved
  const scene = new THREE.Scene()
  // Shown by `render`; a scene inside another scene has no background.
  scene.background = new THREE.Color(0x020203)
  const shadows = createVicinityShadows()
  const view = isStarBody(body)
    ? createStarView(PLANET_RADIUS, body)
    : createSurfaceView(
        PLANET_RADIUS,
        body,
        { uniforms: shadows, declarations: VICINITY_SHADOW_GLSL, enabled: options.shadows !== false },
        { quality, style: resolved.style },
      )
  const surface = view.kind === 'planet' ? view : undefined
  const planet = view.mesh
  planet.rotation.order = 'ZXY'
  const uniforms = (planet.material as THREE.ShaderMaterial).uniforms
  tuneGrade(uniforms)
  liveUniforms(uniforms, resolved.style)
  const radius = PLANET_RADIUS * planet.scale.x

  /** Carries the axis tilt but not the spin, so rings stay put while the surface turns. */
  const equator = new THREE.Group()
  equator.rotation.order = 'ZXY'
  scene.add(planet, equator)
  // Drawn by `render` only: a host's scene has its own sky.
  const sky = options.sky === false ? undefined : createStarSky(seedFor(resolved.world.seed, 'sky'))

  let moons: Moon[] = [],
    ring: ReturnType<typeof createBandedRing> | undefined,
    companionsKey = ''
  function disposeCompanions() {
    for (const moon of moons) {
      moon.mesh.geometry.dispose()
      ;(moon.mesh.material as THREE.Material).dispose()
    }
    if (ring) {
      ring.ring.geometry.dispose()
      ring.texture.dispose()
      ;(ring.ring.material as THREE.Material).dispose()
    }
    equator.clear()
    moons = []
    ring = undefined
  }
  /** Moons and rings rebuild in place; they are cheap and need no planet preparation. */
  function buildCompanions() {
    const key = JSON.stringify([
      resolved.moons,
      resolved.moonSize,
      resolved.moonDistance,
      resolved.moonTint,
      resolved.rings,
      resolved.world.seed,
    ])
    if (key === companionsKey) return
    companionsKey = key
    disposeCompanions()
    const seed = resolved.world.seed
    if (resolved.rings.length) {
      ring = createBandedRing(
        radius,
        resolved.rings,
        seededRandom((seed ^ PLANET_RING_SALT) >>> 0),
        options.shadows === false ? undefined : shadows,
      )
      equator.add(ring.ring)
    }
    const random = seededRandom((seed ^ PLANET_MOON_SALT) >>> 0)
    const tint = resolved.moonTint && new THREE.Color(...resolved.moonTint)
    let innerReach = 0
    for (let index = 0; index < resolved.moons; index++) {
      const moon = createMoon({
        planetRadius: radius,
        random,
        seed,
        index,
        shadows: options.shadows === false ? undefined : shadows,
        ringOuter: ring?.outer,
        size: resolved.moonSize,
        distance: resolved.moonDistance,
        innerReach,
        tint,
      })
      innerReach = moon.orbitRadius + moon.radius
      equator.add(moon.mesh)
      moons.push(moon)
    }
  }
  buildCompanions()

  let covered = false
  const glow = createCelestialGlow(renderer, {
    bloom: () => quality !== 'low' && !covered,
    temporal: () => quality === 'high',
    // Max shades every drawing-buffer pixel on every frame, including on high-DPI displays.
    skyScale: () =>
      quality === 'max' ? 1 : Math.min(1, (SKY_DENSITY[quality] * lookMultiplier('skyDensity')) / Math.max(renderer.getPixelRatio(), 1e-3)),
  })

  let disposal: Promise<void> | undefined
  const lifetime = new AbortController()
  const signal = lifetime.signal
  const canvas = renderer.domElement
  let contextVersion = 0
  const lost = () => contextVersion++
  canvas?.addEventListener('webglcontextlost', lost)

  function waitForRestoration() {
    return new Promise<void>(resolve => {
      const finish = () => {
        canvas.removeEventListener('webglcontextrestored', finish)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      signal.addEventListener('abort', finish, { once: true })
      canvas.addEventListener('webglcontextrestored', finish, { once: true })
    })
  }
  async function prepareView(): Promise<number> {
    for (;;) {
      signal.throwIfAborted()
      const gl = renderer.getContext()
      if (gl.isContextLost()) await waitForRestoration()
      signal.throwIfAborted()
      const version = contextVersion
      try {
        // Weather and gas flow are prepared for the host's first clock time.
        await surface?.prepare(renderer, initialTime * lookMultiplier('weatherSpeed'))
      } catch (error) {
        if (version === contextVersion && !gl.isContextLost()) throw error
        continue
      }
      if (version === contextVersion && !gl.isContextLost()) return version
    }
  }

  const request = isStarBody(body) ? undefined : acquirePlanetPixels(body, isGasBody(body) ? undefined : resolved.style.air)
  // Programs, targets and bakes that need no worker pixels run while the worker works.
  const preparing = Promise.resolve().then(prepareView)
  void preparing.catch(() => {})
  // Nothing is installed after failed generation: stop work that waits for it.
  void request?.data.catch(error => {
    lifetime.abort(error)
    surface?.cancelPreparation?.()
  })
  const installed = Promise.resolve(request?.data).then(async data => {
    signal.throwIfAborted()
    if (data && surface && !isStarBody(body)) {
      surface.install(data)
      await prepareLookMaps(planet, body, data, signal)
    }
    // Compile every shader off the main thread, then draw once out of sight, before the first
    // real draw. Three otherwise waits inside that draw for the surface program to link and for
    // the driver to build its pipeline, which blocks the page for a second or more.
    // Every pass that draws these objects uses canvas programs (see the glow's targets).
    const reach = radius * 64
    const ahead = new THREE.OrthographicCamera(-reach, reach, reach, -reach, 0, reach * 2)
    scene.updateWorldMatrix(true, false)
    ahead.position.setFromMatrixPosition(scene.matrixWorld)
    ahead.position.z += reach
    let version = await preparing
    const interrupted = () => version !== contextVersion || renderer.getContext().isContextLost()
    const cancelled = () => signal.aborted || interrupted()
    for (;;) {
      signal.throwIfAborted()
      // The context can be lost during the worker wait, scene compile or draw-ahead fence.
      if (!interrupted()) {
        try {
          surface?.upload(renderer)
          planet.visible = true
          await Promise.all([scene, ...(sky ? [sky.object] : [])].map(object => compileForTarget(renderer, null, object, ahead, scene)))
          if (!cancelled()) await drawAhead(renderer, scene, ahead, cancelled)
        } catch (error) {
          if (!interrupted()) throw error
        }
        signal.throwIfAborted()
        if (!interrupted()) return
      }
      version = await prepareView()
    }
  })
  const cancellation = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  const ready = Promise.race([installed, cancellation]).finally(() => canvas?.removeEventListener('webglcontextlost', lost))

  const viewSize = new THREE.Vector2()
  let canvasAir: THREE.Texture | undefined
  const planeRotation = new THREE.Quaternion()
  let lastTime = 0
  const sun = new THREE.Vector3(),
    toward = new THREE.Vector3(),
    offset = new THREE.Vector3()
  return {
    scene,
    planet,
    radius,
    get moons() {
      return moons.map(moon => moon.mesh)
    },
    get ring() {
      return ring?.ring
    },
    get resolved() {
      return resolved
    },
    ready,
    canApply(next: WorldDescription): boolean {
      return !disposal && builtPreparation === preparationKey(next)
    },
    apply(next: WorldDescription) {
      if (disposal) return
      const before = resolved,
        after = resolve(next)
      // Keep the turn at the last drawn time, so a new spin speed does not jump the surface around.
      resolved = { ...after, spinPhase: before.spinPhase + lastTime * (before.spinRate - after.spinRate) }
      liveUniforms(uniforms, resolved.style)
      if (view.kind === 'star' && isStarBody(after.body)) view.restyle(after.body)
      else if (surface && !isStarBody(after.body)) surface.restyle(after.body, after.style)
      buildCompanions()
      glow.invalidate()
    },
    update(camera: THREE.Camera, time: number) {
      lastTime = time
      if (options.orientation) planet.quaternion.copy(options.orientation).normalize()
      else planet.rotation.set(resolved.axisTilt, resolved.spinPhase + time * resolved.spinRate, resolved.axisLongitude)
      if (view.kind === 'star') {
        scene.updateWorldMatrix(true, true)
        view.update(time)
        return
      }
      equator.rotation.set(resolved.axisTilt, 0, resolved.axisLongitude)
      if (options.companionPlane) {
        const normal = offset.copy(options.companionPlane)
        if (!Number.isFinite(normal.lengthSq()) || normal.lengthSq() === 0) throw new Error('companionPlane must be finite and nonzero')
        // Tilt the authored orbital frame onto the requested plane. Rebuilding
        // from +y alone loses its in-plane rotation and jumps the moon phases.
        toward.set(0, 1, 0).applyQuaternion(equator.quaternion)
        equator.quaternion.premultiply(planeRotation.setFromUnitVectors(toward, normal.normalize()))
      }
      for (const moon of moons) {
        const angle = moon.phase + time * moon.speed
        moon.mesh.position.set(Math.cos(angle) * moon.orbitRadius, 0, Math.sin(angle) * moon.orbitRadius)
        moon.mesh.rotation.y = -angle
      }
      // The host may have moved, turned or scaled the system, or anything above it.
      scene.updateWorldMatrix(true, true)
      if (options.sun) sun.copy(options.sun).normalize()
      else sun.set(...resolved.sunDirection)
      view.update(sun, camera, time * lookMultiplier('weatherSpeed'))
      if (ring) {
        // From the planet toward the camera.
        if ((camera as THREE.OrthographicCamera).isOrthographicCamera) camera.getWorldDirection(toward).negate()
        else camera.getWorldPosition(toward).sub(planet.getWorldPosition(offset)).normalize()
        const behind = -sun.dot(toward)
        ;(ring.ring.material as THREE.MeshStandardMaterial).emissive.setScalar(
          THREE.MathUtils.smoothstep(behind, 0.1, 0.95) * RING_BACKLIGHT,
        )
      }
      // Shadows are solved in the system's own frame, so they follow it wherever the host puts it.
      const frame = shadows.uVicinityFrame.value.copy(scene.matrixWorld).invert()
      shadows.uSunWorld.value.copy(sun)
      shadows.uSunDirection.value.copy(sun).transformDirection(frame)
      shadows.uSunLight.value.setRGB(...resolved.sun).multiplyScalar(SUN_LIGHT)
      shadows.uSkyLight.value.copy(SKY_LIGHT).multiplyScalar(resolved.ambient)
      uniforms.uAmbient.value = resolved.ambient
      shadows.uPlanetRadius.value = radius
      shadows.uRingInner.value = ring?.ring.visible ? radius * ring.inner : 0
      shadows.uRingOuter.value = ring?.ring.visible ? radius * ring.outer : 0
      shadows.uRingTexture.value = ring?.texture ?? EMPTY_RING_TEXTURE
      shadows.uRingNormal.value.set(0, 1, 0).transformDirection(equator.matrixWorld).transformDirection(frame)
      shadows.uMoons.value.forEach((target, index) => {
        const moon = moons[index]
        if (!moon || !moon.mesh.visible) target.set(0, 0, 0, 0)
        else {
          moon.mesh.getWorldPosition(offset).applyMatrix4(frame)
          target.set(offset.x, offset.y, offset.z, moon.radius)
        }
      })
    },
    render(camera: THREE.Camera, target: THREE.WebGLRenderTarget | null = null) {
      // Scattering tables can arrive several frames after the edit.
      if (!target && canvasAir !== uniforms.uAirLut?.value) {
        canvasAir = uniforms.uAirLut?.value
        glow.invalidate()
      }
      covered = !target && !renderer.clippingPlanes?.length && planetCoversSky(scene, planet, view.limb, camera)
      if (sky && !covered) {
        if (target) viewSize.set(target.width, target.height)
        else renderer.getSize(viewSize)
        sky.update(camera, viewSize.x, viewSize.y)
      }
      glow.render(scene, camera, target, sky && !covered ? [sky.object] : [])
    },
    dispose() {
      if (disposal) return disposal
      lifetime.abort(new Error('Planet preparation cancelled'))
      request?.cancel()
      disposeCompanions()
      sky?.dispose()
      glow.dispose()
      return (disposal = view.dispose() ?? Promise.resolve())
    },
  }
}
