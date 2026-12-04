import * as THREE from 'three'
import { isGasBody, type PlanetBody } from './generator/body.js'
import { requestPlanetPixels } from './surface/loader.js'
import { lookMultiplier } from './surface/lookTuning.js'
import { createSurfaceView, type SurfaceQuality } from './surface/view.js'
import { updateCustomColours, customColours, styleColours, type PlanetStyle } from './surface/style.js'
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
  SUN_LIGHT,
  VICINITY_SHADOW_GLSL,
  type Moon,
} from './companions.js'
import { createCelestialGlow } from './glow.js'
import { resolveWorld, type ResolvedWorld } from './resolve.js'
import { createStarSky } from './sky.js'
import { prepareLookMaps } from './tuning.js'
import { COLOR_FIELDS, NUMBER_FIELDS, parseWorld, type WorldDescription } from './world.js'

/** The planet's sphere radius in scene units, before its presentation scale. */
export const PLANET_RADIUS = 10
/** Sky pixels per CSS pixel on each quality, for each viewport. */
const SKY_DENSITY: Record<SurfaceQuality, number> = { low: 0.6, medium: 0.75, high: 0.9 }

/**
 * Required quality plus optional stars and precompiled live colour uniforms. Quality changes
 * require a replacement system.
 */
export type PlanetSystemOptions = {
  quality: SurfaceQuality
  /** A field of background stars. */
  sky?: boolean
  /**
   * Build the shader with colour uniforms even when the world keeps every
   * default colour, so later lava, tar, shallows, city and sunlight colour
   * edits apply live. Without it, the first such edit needs a new system.
   */
  liveColours?: boolean
}

/** Construction inputs, excluding fields implemented by live uniforms or companions. */
function preparationKey(input: WorldDescription): string {
  const world = { ...parseWorld(input) }
  for (const field of NUMBER_FIELDS) if (field.live) delete world[field.key]
  delete world.rings
  world.colors = Object.fromEntries(
    Object.entries(world.colors ?? {}).filter(([key]) => !COLOR_FIELDS.find(field => field.key === key)!.live),
  )
  return JSON.stringify(world)
}

/** Development tuning multipliers that change what the generator is asked for. */
function tuned(resolved: ResolvedWorld): ResolvedWorld {
  const body = resolved.body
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
  set('uCities', style.night.cities * lookMultiplier('nightLights'))
  if (uniforms.uShallowGlow) uniforms.uShallowGlow.value.w = style.night.shallowsStrength
  if (uniforms.uCloudTint) uniforms.uCloudTint.value.set(...style.look.cloudTint).multiplyScalar(lookMultiplier('cloudBrightness'))
  if (uniforms.uGasLook) uniforms.uGasLook.value.set(style.gas.turbulence, style.gas.ice, style.gas.thermal)
  updateCustomColours(uniforms, style)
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

/** What createPlanetSystem returns: the three.js objects of one planet and the calls that drive it. */
export type PlanetSystem = {
  /**
   * Everything the system draws. Add it to your own scene to share depth with
   * your objects, and set its position to move the planet. Do not scale it.
   */
  scene: THREE.Scene
  /** Turn this to turn the whole system; the sun stays where it is. */
  root: THREE.Group
  planet: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  /** The planet's visible radius in scene units. */
  radius: number
  readonly moons: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>[]
  /** The ring, one annulus carrying every band, or undefined without rings. */
  readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshStandardMaterial> | undefined
  /** The world as built or last applied, with every default filled in. */
  readonly resolved: ResolvedWorld
  /** Resolves once the surface is generated, uploaded and its programs prepared. Rejects if disposed first. */
  ready: Promise<void>
  /** @deprecated Checks colour support only. Use canApplyLive. */
  canApply(next: WorldDescription): boolean
  /**
   * Whether apply(next) is safe for this built system: all construction fields
   * match and its shader supports the requested live colours. Validates next.
   * Conservative: an explicit construction override may require a rebuild even
   * when it equals the default. Renderer options require a separate rebuild.
   */
  canApplyLive(next: WorldDescription): boolean
  /** Apply a world whose preparation fields match the built one: uniforms, light, moons and rings. */
  apply(next: WorldDescription): void
  /** Pose and light the system for a clock time in seconds. Call before every draw. */
  update(camera: THREE.Camera, time: number): void
  /**
   * Draw the system alone through the sky compositor: reduced-density sky and
   * bloom of the air's limb. Clears its destination, so it is not an overlay.
   */
  render(camera: THREE.Camera, target?: THREE.WebGLRenderTarget | null): void
  /** Cancel pending work and free everything the system created. Stop drawing it first. */
  dispose(): Promise<void> | undefined
}

/**
 * One planet with its air, clouds, moons, rings, sunlight and an optional
 * star sky, built from a world description on a caller's renderer. The planet
 * starts at the origin; move it with `scene.position`. The caller owns the
 * camera and the clock.
 *
 * Await `ready`, then each frame call `update(camera, seconds)` followed by
 * either `render(camera)` or your own `renderer.render` of a scene that
 * contains `system.scene`. Call `dispose()` when done.
 */
export function createPlanetSystem(renderer: THREE.WebGLRenderer, world: WorldDescription, options: PlanetSystemOptions): PlanetSystem {
  let resolved = tuned(resolveWorld(world))
  const builtPreparation = preparationKey(resolved.world)
  const { body } = resolved
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x020203)
  const shadows = createVicinityShadows()
  shadows.uRingDensity.value = 1
  const view = createSurfaceView(
    PLANET_RADIUS,
    body,
    { uniforms: shadows, declarations: VICINITY_SHADOW_GLSL, enabled: true },
    {
      quality: options.quality,
      style: options.liveColours ? { ...resolved.style, colours: styleColours(resolved.style) } : resolved.style,
    },
  )
  const planet = view.mesh
  planet.rotation.order = 'ZXY'
  const uniforms = (planet.material as THREE.ShaderMaterial).uniforms
  tuneGrade(uniforms)
  liveUniforms(uniforms, resolved.style)
  const customProgram = options.liveColours || customColours(resolved.style)
  const radius = PLANET_RADIUS * planet.scale.x

  /** Turned by the caller's trackball; everything else hangs from it. */
  const root = new THREE.Group()
  /** Carries the axis tilt but not the spin, so rings stay put while the surface turns. */
  const equator = new THREE.Group()
  equator.rotation.order = 'ZXY'
  root.add(planet, equator)
  scene.add(root)

  const sky = options.sky === false ? undefined : createStarSky(seedFor(resolved.world.seed, 'sky'))
  if (sky) scene.add(sky.object)

  let moons: Moon[] = [],
    ring: ReturnType<typeof createBandedRing> | undefined,
    companionsKey = ''
  function disposeCompanions() {
    for (const moon of moons) {
      moon.mesh.geometry.dispose()
      moon.texture.dispose()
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
    const key = JSON.stringify([resolved.moons, resolved.moonSize, resolved.moonTint, resolved.rings, resolved.world.seed])
    if (key === companionsKey) return
    companionsKey = key
    disposeCompanions()
    const seed = resolved.world.seed
    if (resolved.rings.length) {
      ring = createBandedRing(radius, resolved.rings, seededRandom((seed ^ PLANET_RING_SALT) >>> 0), shadows)
      equator.add(ring.ring)
    }
    const random = seededRandom((seed ^ PLANET_MOON_SALT) >>> 0)
    const tint = resolved.moonTint && new THREE.Color(...resolved.moonTint)
    for (let index = 0; index < resolved.moons; index++) {
      const moon = createMoon({
        planetRadius: radius,
        random,
        seed,
        index,
        shadows,
        ringed: Boolean(ring),
        ringOuter: ring?.outer,
        size: resolved.moonSize,
        tint,
      })
      equator.add(moon.mesh)
      moons.push(moon)
    }
  }
  buildCompanions()

  const glow = createCelestialGlow(renderer, {
    bloom: () => options.quality !== 'low',
    skyScale: () => Math.min(1, SKY_DENSITY[options.quality] / Math.max(renderer.getPixelRatio(), 1e-3)),
  })

  let disposed = false
  const request = requestPlanetPixels(body, isGasBody(body) ? undefined : resolved.style.air)
  const ready = request.data.then(async data => {
    if (disposed) throw new Error('Planet preparation cancelled')
    view.install(data)
    if (view.prepare) await view.prepare(renderer, 0)
    await prepareLookMaps(planet, body)
    if (disposed) throw new Error('Planet preparation cancelled')
    planet.visible = true
  })

  const viewSize = new THREE.Vector2()
  const sun = new THREE.Vector3(),
    toward = new THREE.Vector3(),
    offset = new THREE.Vector3()
  return {
    /**
     * Everything the system draws. Add it to your own scene to share depth with
     * your objects, and set its position to move the planet. Do not scale it.
     */
    scene,
    /** Turn this to turn the whole system; the sun stays where it is. */
    root,
    planet,
    /** The planet's visible radius in scene units. */
    radius,
    get moons() {
      return moons.map(moon => moon.mesh)
    },
    /** The ring, one annulus carrying every band, or undefined without rings. */
    get ring() {
      return ring?.ring
    },
    get resolved() {
      return resolved
    },
    /** Resolves once the surface is generated, uploaded and its programs prepared. */
    ready,
    /** @deprecated Checks colour support only. Use canApplyLive. */
    canApply(next: WorldDescription) {
      return customProgram || !customColours(tuned(resolveWorld(next)).style)
    },
    /**
     * Whether apply(next) is safe for this built system: all construction fields
     * match and its shader supports the requested live colours. Validates next.
     * Conservative: an explicit construction override may require a rebuild even
     * when it equals the default. Renderer options require a separate rebuild.
     */
    canApplyLive(next: WorldDescription): boolean {
      return !disposed && builtPreparation === preparationKey(next) && (customProgram || !customColours(tuned(resolveWorld(next)).style))
    },
    /** Apply a world whose preparation fields match the built one: uniforms, light, moons and rings. */
    apply(next: WorldDescription) {
      resolved = { ...tuned(resolveWorld(next)), body }
      liveUniforms(uniforms, resolved.style)
      buildCompanions()
    },
    /** Pose and light the system for a clock time in seconds. Call before every draw. */
    update(camera: THREE.Camera, time: number) {
      planet.rotation.set(resolved.axisTilt, resolved.spinPhase + time * resolved.spinRate, resolved.axisLongitude)
      equator.rotation.set(resolved.axisTilt, 0, resolved.axisLongitude)
      for (const moon of moons) {
        const angle = moon.phase + time * moon.speed
        moon.mesh.position.set(Math.cos(angle) * moon.orbitRadius, 0, Math.sin(angle) * moon.orbitRadius)
        moon.mesh.rotation.y = -angle
      }
      // The host may have moved, turned or scaled the system, or anything above it.
      scene.updateWorldMatrix(true, true)
      sun.set(...resolved.sunDirection)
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
      shadows.uPlanetRadius.value = radius
      shadows.uRingInner.value = ring ? radius * ring.inner : 0
      shadows.uRingOuter.value = ring ? radius * ring.outer : 0
      shadows.uRingTexture.value = ring?.texture ?? EMPTY_RING_TEXTURE
      shadows.uRingNormal.value.set(0, 1, 0).transformDirection(equator.matrixWorld).transformDirection(frame)
      shadows.uMoons.value.forEach((target, index) => {
        const moon = moons[index]
        if (!moon) target.set(0, 0, 0, 0)
        else {
          moon.mesh.getWorldPosition(offset).applyMatrix4(frame)
          target.set(offset.x, offset.y, offset.z, moon.radius)
        }
      })
      if (sky) {
        renderer.getSize(viewSize)
        sky.update(camera, Math.max(viewSize.x, viewSize.y))
      }
    },
    /**
     * Draw the system alone through the sky compositor: reduced-density sky and
     * bloom of the air's limb. Clears its destination, so it is not an overlay.
     */
    render(camera: THREE.Camera, target: THREE.WebGLRenderTarget | null = null) {
      glow.render(scene, camera, target)
    },
    /** Cancel pending work and free everything the system created. Stop drawing it first. */
    dispose() {
      if (disposed) return
      disposed = true
      request.cancel()
      disposeCompanions()
      sky?.dispose()
      glow.dispose()
      return view.dispose()
    },
  }
}
