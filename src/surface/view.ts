import * as THREE from 'three'
import { footprint, FOOTPRINT_GLSL } from './footprint.js'
import { isGasBody, type PlanetBody } from '../generator/body.js'
import type { PlanetPixels } from './data.js'
import { planetVertex, solidFragment } from './shaders.js'
import { gasAppearanceUniforms, gasWeatherMipmaps } from './gasAppearance.js'
import { cloudMotion, cloudSeedOffset, cyclones } from './clouds.js'
import { createWeatherSim } from './weatherSim.js'
import { acquireSurfaceNoise } from './detailNoise.js'

import { acquireSurfaceGeometry } from './geometry.js'
import { CELESTIAL_OCCLUDER_LAYER } from '../layers.js'
import { atmosphereUniforms, createAtmosphere, updateAtmosphere } from './atmosphere.js'
import { createAurora } from './aurora.js'
import { nightTime, nightUniforms } from './nightSide.js'
import { gasLookUniforms, lookUniforms } from './worldLooks.js'
import { biomeDetailUniforms, createBiomeRecolour, landPaletteChanged, setBiomePalette } from './biomeDetail.js'
import { solidSurfaceDefines } from './surfaceFeatures.js'
import { atmosphereTableFragment, createSurfaceAirTables } from './airScattering.js'
import { planetGradeUniforms } from './planetGrade.js'
import { createGasSim } from './gasSim.js'
import { gasFlowClock, gasFlowUniforms } from './gasFlow.js'
import { gasSurfaceFragment } from './gasShaders.js'
import { createLandDetail, landDetailDefines } from './landDetail.js'

import { planetFeature } from './features.js'
import { colourUniforms, type PlanetStyle } from './style.js'
import { defaultPlanetStyle } from '../kinds.js'
import { compileForTarget } from '../shaderPreparation.js'

const SAND = new THREE.Color('#e6d3a3')

/** Renderer detail and lighting. Canonical geography is identical on every tier. */
export type SurfaceQuality = 'low' | 'medium' | 'high' | 'max'

/** Written out so the declarations do not depend on one three.js typings release. */
export type SurfaceView = {
  kind: 'planet'
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  limb: THREE.Object3D
  /** Compiles and bakes; may start before install, and settles once installed data is prepared too. */
  prepare(renderer: THREE.WebGLRenderer, time?: number): Promise<void>
  cancelPreparation: (() => void) | undefined
  install(data: PlanetPixels): THREE.Texture[]
  upload(renderer: THREE.WebGLRenderer): void
  /**
   * Show a body and style that differ from the built ones only in
   * presentation: geography must be identical. The one place live colour edits
   * reach the surface after construction; works before or after `install`.
   * A new kind of air shows a moment later, once a worker has built its
   * scattering tables; until then the previous air stays on screen whole.
   */
  restyle(body: PlanetBody, style: PlanetStyle): void
  /** `sun` is a world-space direction toward the sun; the mesh's world matrix must be current. */
  update(sun: THREE.Vector3, camera: THREE.Camera, time: number): void
  dispose(): Promise<void> | undefined
}

/**
 * Build a surface mesh and its GPU resources. Install worker data, await prepare, update
 * sun/view/time, and dispose the view when done.
 */
export function createSurfaceView(
  radius: number,
  body: PlanetBody,
  shadows: {
    uniforms: Record<string, THREE.IUniform>
    declarations: string
    enabled: boolean
  },
  options: {
    quality: SurfaceQuality
    /** How the world is dressed; its family's or palette's plain style when absent. */
    style?: PlanetStyle
  },
): SurfaceView {
  const gas = isGasBody(body),
    textures: THREE.Texture[] = []
  const flow = gas && planetFeature('gasflow')
  // Gas giants also use the shared lattice for their presentation streaks.
  const noise = acquireSurfaceNoise()
  const noiseCorners = gas ? undefined : acquireSurfaceNoise('corners')
  const max = options.quality === 'max'
  const shape = acquireSurfaceGeometry(radius, max)
  const geometry = shape.geometry
  const tier = options.quality
  const style = options.style ?? defaultPlanetStyle(body)
  const look = style.look,
    air = style.air,
    airUniforms = { ...atmosphereUniforms(air), ...nightUniforms(style.night) }
  // Solid worlds' air from scattering tables, shared by the surface and its limb ring.
  const airTables = createSurfaceAirTables(body, air, next => updateAtmosphere(airUniforms, next))
  Object.assign(airUniforms, airTables?.uniforms)
  const aurora = !gas && planetFeature('night') ? createAurora(body.seed, style.night) : undefined
  const landDetail = gas ? undefined : createLandDetail()
  const biomeDetail = gas ? undefined : biomeDetailUniforms(body)
  const colours = colourUniforms(style)
  const uniforms = {
    ...shadows.uniforms,
    ...airUniforms,
    ...aurora?.uniforms,
    ...lookUniforms(look),
    ...(gas ? gasLookUniforms(style.gas) : {}),
    ...(gas ? gasAppearanceUniforms(body) : {}),
    ...(flow && gas ? gasFlowUniforms(body) : {}),
    ...biomeDetail,
    ...(gas ? {} : planetGradeUniforms(style.grade)),
    ...(gas ? { uSunTint: colours.uSunTint } : colours),
    ...landDetail?.uniforms,
    uSun: { value: new THREE.Vector3(0, 0, 1) },
    /** Multiplies the night-side fill light; 0 is black. */
    uAmbient: { value: 1 },
    uViewer: { value: new THREE.Vector4(0, 0, 1, 0) },
    uField: { value: null as THREE.Texture | null },
    uBiomes: { value: null as THREE.Texture | null },
    uGasWeather: { value: null as THREE.Texture | null },
    uSurfaceNoise: { value: noise.texture },
    ...(noiseCorners ? { uSurfaceNoiseCorners: { value: noiseCorners.texture } } : {}),
    uCanonicalCubic: { value: 1 },
    uDetailQuality: { value: tier === 'low' ? 0.3 : tier === 'medium' ? 0.65 : 1 },
    uSea: { value: gas ? 0 : body.terrain.sea },
    uWarmth: { value: gas ? 1 : body.climate.warmth },
    uClouds: { value: gas ? 0 : body.clouds.coverage },
    uCloudSeed: { value: new THREE.Vector3().fromArray(cloudSeedOffset(gas ? body.seed : body.clouds.seed)) },
    uCyclones: {
      value: cyclones(gas ? body.seed : body.clouds.seed, gas ? 0 : body.clouds.coverage, look.storminess).map(
        c => new THREE.Vector4(...c),
      ),
    },
    uCloudDrift: { value: new THREE.Vector2(1, 0) },
    uCloudEvolution: { value: new THREE.Vector3(1, 0, 0) },
    uOcean: { value: new THREE.Color(gas ? '#102735' : body.palette.ocean) },
    uSnow: { value: new THREE.Color(gas ? '#ffffff' : body.palette.snow) },
    uRock: { value: new THREE.Color(gas ? '#8b8378' : body.palette.rock) },
    uSand: { value: new THREE.Color(gas ? '#d8c08a' : body.palette.desert).lerp(SAND, 0.45) },
  }
  // Live land palette edits recolour the baked biome map on the GPU; untouched worlds show the baked map.
  const recolour = biomeDetail && createBiomeRecolour(biomeDetail.uBiomePalette.value)
  let baked: THREE.Texture | null = null,
    recoloured = false
  // Clouds come from a simulated weather texture that is a pure function of shared time.
  const weatherSim =
    !gas && planetFeature('weather')
      ? createWeatherSim({
          seed: body.clouds.seed,
          coverage: body.clouds.coverage,
          storminess: look.storminess,
          change: look.weatherChange,
          cloudSeed: uniforms.uCloudSeed.value,
          noise: noise.texture,
        })
      : undefined
  if (weatherSim) Object.assign(uniforms, weatherSim.uniforms)
  const sim = gas && planetFeature('gassim') ? createGasSim(body, uniforms, tier, flow) : undefined
  if (sim) Object.assign(uniforms, sim.uniforms)

  const preparation = sim ?? weatherSim
  const shadow = shadows.enabled ? 'shadow=vicinityRingShade(vVicinityPos)*vicinityMoonShade(vVicinityPos);' : ''
  const fragmentShader = gas
    ? gasSurfaceFragment({ simulation: !!sim, flow, shadows: shadows.enabled ? shadows.declarations : '', shadow })
    : solidFragment()
        .replace('// SHADOW_DECLARATIONS', shadows.enabled ? shadows.declarations : '')
        .replace('// SHADOW_VALUE', shadow)
  const material = new THREE.ShaderMaterial({
    uniforms: Object.assign(uniforms, { uFootprint: footprint }),
    vertexShader: planetVertex,
    fragmentShader: FOOTPRINT_GLSL + fragmentShader,
    defines: gas
      ? {
          ...(max ? { PLANET_MAX: 1 } : {}),
          ...(tier === 'high' || max ? { GAS_FINE_DETAIL: 1 } : {}),
          ...(flow && tier === 'low' ? { GAS_FLOW_LOW: 1 } : {}),
          // Cosmetic: low keeps the one colour fetch when magnified.
          ...(tier === 'low' ? { GAS_SIM_FAR: 1 } : {}),
        }
      : {
          ...(max ? { PLANET_MAX: 1 } : {}),
          PLANET_DETAIL_LAYERS: tier === 'low' ? 1 : tier === 'medium' ? 2 : max ? 5 : 3,
          ...solidSurfaceDefines(),
          ...landDetailDefines(tier),
          ...(weatherSim ? { PLANET_WEATHER: 1 } : {}),
          ...(weatherSim && planetFeature('cloudlight') ? { PLANET_CLOUD_LIGHT: 1 } : {}),
          ...(weatherSim && tier !== 'low' && planetFeature('billows') ? { PLANET_BILLOWS: 1 } : {}),
        },
  })
  const mesh = new THREE.Mesh(geometry, material)
  if (weatherSim || recolour)
    mesh.onBeforeRender = renderer => {
      weatherSim?.render(renderer)
      if (recoloured) uniforms.uBiomes.value = recolour!.render(renderer) ?? baked
    }
  if (sim) mesh.onBeforeRender = renderer => sim.render(renderer)
  mesh.name = gas ? 'gas-planet' : 'solid-planet'
  mesh.visible = false
  // Canonical radius is world identity; presentation is deliberately bounded.
  mesh.scale.setScalar(0.76 + Math.min(body.radius, 2.5) * 0.18)
  // Bodies hide the sun and stars behind them from the celestial glow.
  mesh.layers.enable(CELESTIAL_OCCLUDER_LAYER)
  const atmosphere = createAtmosphere(
    radius,
    {
      ...airUniforms,
      uSun: uniforms.uSun,
      uViewer: uniforms.uViewer,
      ...(aurora ? { ...aurora.uniforms, uSurfaceNoise: uniforms.uSurfaceNoise } : {}),
    },
    airTables && atmosphereTableFragment,
    max,
  )
  mesh.add(atmosphere.mesh)
  let landTextures: THREE.Texture[] = []
  let disposed = false,
    /** The surface's own compilation while it is in flight. */
    compiling: Promise<unknown> | undefined
  const inverse = new THREE.Quaternion(),
    viewer = new THREE.Vector3()
  function texture(pixels: PlanetPixels['field'], width: number, height: number, weather = false) {
    const value = new THREE.DataTexture(pixels, width, height)
    value.wrapS = THREE.RepeatWrapping
    value.wrapT = THREE.ClampToEdgeWrapping
    value.colorSpace = THREE.NoColorSpace
    if (weather) value.type = THREE.HalfFloatType
    value.magFilter = THREE.LinearFilter
    value.minFilter = weather ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    value.generateMipmaps = weather
    value.needsUpdate = true
    textures.push(value)
    return value
  }
  return {
    kind: 'planet',
    mesh,
    limb: atmosphere.mesh,
    prepare(renderer: THREE.WebGLRenderer, time?: number) {
      if (disposed) return Promise.reject(new Error('Surface disposed'))
      if (time !== undefined) {
        weatherSim?.setTime(time)
        sim?.update(time)
      }
      // The surface and its air, as the canvas or the system's canvas sky buffer draws them.
      const compiled = (compiling = compileForTarget(renderer, null, mesh, new THREE.OrthographicCamera()).finally(() => {
        if (compiling === compiled) compiling = undefined
      }))
      return Promise.allSettled([compiled, preparation?.prepare(renderer)]).then(results => {
        for (const result of results) if (result.status === 'rejected') throw result.reason
      })
    },
    cancelPreparation: preparation?.cancel,
    install(data: PlanetPixels) {
      const field = texture(data.field, data.width, data.height, gas)
      uniforms.uField.value = uniforms.uGasWeather.value = field
      sim?.fieldInstalled()
      if (data.biomes) uniforms.uBiomes.value = baked = texture(data.biomes, data.width, data.height)
      if (baked && data.biomeWeights) recolour?.install(baked, data.biomeWeights, data.width, data.height)
      const airTextures = airTables?.install(data) ?? []
      landTextures = landDetail?.install(data) ?? []
      return [...textures, noise.texture, ...(noiseCorners ? [noiseCorners.texture] : []), ...airTextures, ...landTextures]
    },
    upload(renderer: THREE.WebGLRenderer) {
      const weather = uniforms.uGasWeather.value
      if (gas && weather instanceof THREE.DataTexture && weather.generateMipmaps && !renderer.extensions.has('EXT_color_buffer_float')) {
        const { data, width, height } = weather.image
        weather.mipmaps = gasWeatherMipmaps(data as Uint16Array, width, height)
        weather.generateMipmaps = false
      }
      for (const texture of [
        ...textures,
        ...landTextures,
        noise.texture,
        noiseCorners?.texture,
        airTables?.uniforms.uAirLut.value,
        airTables?.uniforms.uAirGround.value,
      ])
        if (texture) renderer.initTexture(texture)
    },
    restyle(next: PlanetBody, style: PlanetStyle) {
      // One line per presentation input, each setting what construction sets from the same body and style.
      if (!isGasBody(next)) {
        if (isGasBody(body)) return
        aurora?.restyle(style.night, uniforms.uNightTime.value)
        uniforms.uClouds.value = next.clouds.coverage
        uniforms.uCyclones.value = cyclones(next.clouds.seed, next.clouds.coverage, style.look.storminess).map(c => new THREE.Vector4(...c))
        weatherSim?.restyle(next.clouds.coverage, style.look.storminess, style.look.weatherChange)
        uniforms.uOcean.value.set(next.palette.ocean)
        setBiomePalette(biomeDetail!.uBiomePalette.value, next)
        uniforms.uSnow.value.set(next.palette.snow)
        uniforms.uRock.value.set(next.palette.rock)
        uniforms.uSand.value.set(next.palette.desert).lerp(SAND, 0.45)
        // Back to the built palette: the baked map, exactly as built.
        recoloured = landPaletteChanged(next, body)
        if (recoloured) recolour!.invalidate()
        else uniforms.uBiomes.value = baked
        // New scattering tables come from a worker; the analytic air follows them, so it changes with them.
        if (airTables) airTables.restyle(style.air)
        else updateAtmosphere(airUniforms, style.air)
      } else {
        const appearance = gasAppearanceUniforms(next)
        uniforms.uGasPalette!.value = appearance.uGasPalette.value
        uniforms.uGasSettings!.value = appearance.uGasSettings.value
        if (uniforms.uGasFlowLab) uniforms.uGasFlowLab.value = gasFlowUniforms(next).uGasFlowLab.value
        updateAtmosphere(airUniforms, style.air)
        // The baked colour reads these and the live gas look.
        sim?.restyle()
      }
    },
    update(sun: THREE.Vector3, camera: THREE.Camera, time: number) {
      mesh.getWorldQuaternion(inverse).invert()
      uniforms.uSun.value.copy(sun).applyQuaternion(inverse).normalize()
      // Every fragment takes its own ray to a perspective camera; an orthographic one sees along one direction.
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        camera.getWorldDirection(viewer).negate().applyQuaternion(inverse)
        uniforms.uViewer.value.set(viewer.x, viewer.y, viewer.z, 0)
      } else {
        mesh.worldToLocal(camera.getWorldPosition(viewer)).divideScalar(radius)
        uniforms.uViewer.value.set(viewer.x, viewer.y, viewer.z, 1)
      }
      const weather = cloudMotion(time)
      uniforms.uCloudDrift.value.fromArray(weather.drift)
      uniforms.uCloudEvolution.value.fromArray(weather.evolution)
      uniforms.uNightTime.value = nightTime(time)
      if (uniforms.uAurora.value > 0) aurora?.update(uniforms.uNightTime.value)
      weatherSim?.setTime(time)
      sim?.update(time)
      if (uniforms.uGasFlowClock) gasFlowClock(uniforms as unknown as ReturnType<typeof gasFlowUniforms>, time)
    },
    dispose() {
      if (disposed) return
      disposed = true
      airTables?.cancel()
      const releaseInputs = () => {
        material.dispose()
        atmosphere.dispose()
        shape.release()
        airTables?.release()
        textures.forEach(t => t.dispose())
        landDetail?.dispose()
        recolour?.dispose()
        noise.release()
        noiseCorners?.release()
      }
      // Cancel now; inputs outlive every compilation still in flight.
      const simulating = preparation?.dispose()
      const settling = simulating || compiling ? Promise.allSettled([simulating, compiling]).then(releaseInputs) : undefined
      if (!settling) releaseInputs()
      return settling
    },
  }
}
