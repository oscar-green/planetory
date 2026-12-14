import * as THREE from 'three'
import { appliesTo, COLOR_FIELDS, createPlanetSystem, newWorld, NUMBER_FIELDS, WORLD_KINDS } from 'planetory'
import { defaults, preparationKey } from '../lab/viewer/settings.ts'

const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true })
renderer.setSize(240, 240)
renderer.toneMapping = THREE.ACESFilmicToneMapping
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 50)
const cases = Object.fromEntries(
  WORLD_KINDS.map(kind => [
    kind.id,
    [
      ...COLOR_FIELDS.filter(f => f.live && appliesTo(f, kind.id)).map(f => ({ key: f.key, type: 'color' })),
      ...NUMBER_FIELDS.filter(f => f.live && appliesTo(f, kind.id)).map(f => ({ ...f, type: 'number' })),
    ],
  ]),
)

let base, original, baseline
const build = world => createPlanetSystem(renderer, world, { quality: 'high', sky: false })
function photos(system, field, type) {
  // The moon controls need the moon in view. For spin advance from phase zero
  // after applying, preserving its documented continuity at the edit time.
  const moon = field === 'moons' || field === 'moonSize' || field === 'moonDistance'
  const directions = [1, -1]
  return directions.map(direction => {
    const half = moon && type === 'color' ? system.radius * 0.3 : system.radius * (moon ? 1.8 : 1.32)
    camera.left = camera.bottom = -half
    camera.right = camera.top = half
    camera.up.set(0, 1, 0)
    camera.position.set(direction * 2, 1, direction * 7)
    camera.lookAt(0, 0, 0)
    const time = field === 'spin' ? 45 : 0
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    system.update(camera, time)
    if (moon && system.moons[0]) {
      const center = system.moons[0].getWorldPosition(new THREE.Vector3())
      camera.position.add(center)
      camera.updateMatrixWorld()
      system.update(camera, time)
    }
    renderer.render(system.scene, camera)
    return renderer.domElement.toDataURL()
  })
}

export default {
  cases,
  async check(kind, field) {
    if (!base) {
      // Ensure effects and companions are present for their colour controls.
      original = kind === 'star' ? newWorld(kind, 1) : { ...newWorld(kind, 1), moons: 1 }
      if (WORLD_KINDS.find(k => k.id === kind).body === 'solid')
        Object.assign(original, { aurora: 0.8, cityLights: 0.6, shallowGlow: 0.6, lava: 0.6 })
      base = build(original)
      await base.ready
      baseline = photos(base)
    }
    const previous = original[field.key] ?? base.resolved.defaults[field.key]
    const value = previous > (field.min + field.max) / 2 ? field.min : field.max
    const next =
      field.type === 'color'
        ? { ...original, colors: { [field.key]: '#fb36c8' } }
        : { ...original, [field.key]: field.key === 'sunAzimuth' ? 0 : field.key === 'moons' ? 0 : value }
    base.update(camera, 0)
    const before = ['spin', 'moons', 'moonSize', 'moonDistance'].includes(field.key) ? photos(base, field.key, field.type) : baseline
    base.update(camera, 0)
    const liveAccepted = base.canApply(next)
    const keyAgrees = preparationKey({ ...defaults(), world: original }) === preparationKey({ ...defaults(), world: next })
    base.apply(next)
    const fresh = build(next)
    try {
      await fresh.ready
      if (field.key === 'air' || field.key === 'airDensity') {
        const table = () => base.planet.material.uniforms.uAirLut?.value
        const deadline = performance.now() + 2000
        while (table() !== fresh.planet.material.uniforms.uAirLut?.value && performance.now() < deadline) {
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
      }
      return { before, live: photos(base, field.key, field.type), fresh: photos(fresh, field.key, field.type), liveAccepted, keyAgrees }
    } finally {
      await fresh.dispose()
      base.update(camera, 0)
      base.apply(original)
    }
  },
  async release() {
    await base?.dispose()
    base = undefined
  },
}
