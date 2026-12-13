// Run after npm run build. One warm-up, then median CPU time on fixed inputs.
// Hash outside the timed section so faster output can be checked for drift.
import { createHash } from 'node:crypto'
import { createBlueprint, createBlueprintPreview } from '../dist/blueprint.js'
import { createGasWeatherBuilder, createPlanetBody, generateGasMap, generateSurfaceField } from '../dist/generator/index.js'
import { samplePlanetPoints } from '../dist/generator/geography.js'
import { resolveWorld } from '../dist/resolve.js'
import { solidAirTables } from '../dist/surface/airTables.js'
import { buildLava } from '../dist/surface/lava.js'
import { buildSeaGlow } from '../dist/surface/seaGlow.js'
import { bakeHorizonRows, buildDrainage, LIGHT_TILE_HEIGHT, LIGHT_WIDTH, reliefTile, shadingRelief } from '../dist/surface/landMaps.js'

const world = { kind: 'continents', seed: 7 }
const body = createPlanetBody({ id: 'solid', seed: 4242, family: 'continental', radius: 1 })
const gas = createPlanetBody({ id: 'gas', seed: 17819, gas: 'lagoon' })
const points = Array.from({ length: 8192 }, (_, i) => {
  const angle = i * 2.399963229728653,
    y = 1 - (2 * (i + 0.5)) / 8192,
    r = Math.sqrt(1 - y * y)
  return [r * Math.cos(angle), y, r * Math.sin(angle)]
})

function digest(result) {
  const json = JSON.stringify(result, (key, value) => {
    if (key === 'timings') return undefined
    return ArrayBuffer.isView(value) ? createHash('sha256').update(value).digest('hex') : value
  })
  return createHash('sha256').update(json).digest('hex').slice(0, 16)
}

function measure(name, build) {
  const result = build()
  const times = []
  for (let i = 0; i < 7; i++) {
    const start = performance.now()
    build()
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  console.log(name.padEnd(22), times[3].toFixed(1).padStart(6), 'ms', digest(result))
  return result
}

console.log(process.version, process.platform, process.arch)
const field = measure('Surface field', () => generateSurfaceField(body))
const { pixels, biomes, width, height } = field
const { shading, smooth, filled, outflow } = measure('Drainage', () =>
  buildDrainage(pixels, biomes, width, height, body.terrain.sea, body.terrain.seed),
)
const relief = shadingRelief(shading, body.terrain.sea)
measure('Terrain horizons', () => bakeHorizonRows(relief, width, height, 0, LIGHT_TILE_HEIGHT))
const { sea, seed } = body.terrain
const { air } = resolveWorld(world).style
measure('Atmosphere', () => solidAirTables(air))
measure('Relief tile', () => reliefTile(shading, width, height, sea))
measure('Lava', () => buildLava({ field: pixels, biomes, smooth, filled, width, height, sea, seed }).map)
measure('Sea glow', () =>
  buildSeaGlow({ smooth, outflow, width, height, sea, seed, tileWidth: LIGHT_WIDTH, tileHeight: LIGHT_TILE_HEIGHT }),
)
measure('Blueprint preview', () => createBlueprintPreview(world))
measure('Full blueprint', () => createBlueprint(world))
measure('8,192 survey points', () => samplePlanetPoints(body, points))
measure('Gas weather', () => {
  const builder = createGasWeatherBuilder(gas)
  let result
  while (!result) result = builder.step()
  return result
})
measure('Gas colour map', () => generateGasMap(gas))
measure('Gas blueprint', () => createBlueprint({ kind: 'giant', seed: 7 }))
