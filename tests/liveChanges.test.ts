import { test, expect } from 'vitest'
import * as THREE from 'three'
import { createPlanetSystem, newWorld, WORLD_KINDS, NUMBER_FIELDS, COLOR_FIELDS, parseWorld, type WorldDescription } from '../src/index.js'

const liveNumbers = new Set([
  'ice',
  'desert',
  'vegetation',
  'dust',
  'cityLights',
  'lava',
  'lightning',
  'shallowGlow',
  'streaks',
  'haze',
  'glow',
  'axisTilt',
  'spin',
  'sunAzimuth',
  'sunElevation',
  'moons',
  'moonSize',
])
const liveColors = new Set(['shallows', 'tar', 'clouds', 'cities', 'lava', 'sun', 'moons'])
const needsColourProgram = new Set(['shallows', 'tar', 'cities', 'lava', 'sun'])
const renderer = { extensions: { has: () => false }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer
function build(world: WorldDescription, liveColours = true) {
  const system = createPlanetSystem(renderer, world, { quality: 'low', sky: false, liveColours })
  system.ready.catch(() => {})
  return system
}

test('canApplyLive handles every numeric and colour field, additions and removals, for every kind', async () => {
  for (const kind of WORLD_KINDS) {
    const world = { ...newWorld(kind.id, 7), moons: 0 }
    const numbers = NUMBER_FIELDS.filter(field => field.applies === 'any' || field.applies === kind.body)
    const colors = COLOR_FIELDS.filter(field => field.applies === 'any' || field.applies === kind.body)
    const explicit = parseWorld({
      ...world,
      ...Object.fromEntries(numbers.map(field => [field.key, field.min])),
      colors: Object.fromEntries(colors.map(field => [field.key, '#123456'])),
    })
    const plain = build(world, false),
      live = build(world),
      overridden = build(explicit)
    try {
      expect(plain.canApplyLive(world)).toBe(true)
      for (const field of numbers) {
        expect(live.canApplyLive({ ...world, [field.key]: field.max }), `${kind.id}/${field.key} add`).toBe(liveNumbers.has(field.key))
        const removed = { ...explicit }
        delete removed[field.key]
        expect(overridden.canApplyLive(removed), `${kind.id}/${field.key} remove`).toBe(liveNumbers.has(field.key))
      }
      for (const field of colors) {
        const next = { ...world, colors: { [field.key]: '#123456' } }
        expect(live.canApplyLive(next), `${kind.id}/${field.key} live colours`).toBe(liveColors.has(field.key))
        expect(plain.canApplyLive(next), `${kind.id}/${field.key} plain shader`).toBe(
          liveColors.has(field.key) && !needsColourProgram.has(field.key),
        )
        const removed = structuredClone(explicit)
        delete removed.colors![field.key]
        expect(overridden.canApplyLive(removed), `${kind.id}/${field.key} remove colour`).toBe(liveColors.has(field.key))
      }
    } finally {
      await plain.dispose()
      await live.dispose()
      await overridden.dispose()
    }
  }
})

test('identity, styles, liquid, rings and validation have explicit live-edit semantics', async () => {
  const world = { ...newWorld('continents', 7), moons: 0 }
  const system = build(world)
  try {
    expect(system.canApplyLive(structuredClone(world))).toBe(true)
    expect(system.canApplyLive({ ...world, seed: 8 })).toBe(false)
    for (const kind of WORLD_KINDS) expect(system.canApplyLive({ ...world, kind: kind.id })).toBe(kind.id === 'continents')
    const styles = WORLD_KINDS.find(kind => kind.id === 'continents')!.styles
    expect(system.canApplyLive({ ...world, style: styles[0].id })).toBe(true)
    for (const style of styles.slice(1)) expect(system.canApplyLive({ ...world, style: style.id })).toBe(false)
    expect(system.canApplyLive({ ...world, liquid: 'tar' })).toBe(false)
    const ring = { inner: 1.4, outer: 2.4, opacity: 0.7, color: '#c8b89a' }
    for (const change of [{}, { inner: 1.5 }, { outer: 2.6 }, { opacity: 0.4 }, { color: '#123456' }])
      expect(system.canApplyLive({ ...world, rings: [{ ...ring, ...change }] })).toBe(true)
    system.apply({ ...world, rings: [ring] })
    expect(system.canApplyLive(world)).toBe(true)
    for (const invalid of [{ format: 'bad' }, { version: 99 }, { seed: -1 }, { unknown: 1 }, { rings: [{ ...ring, outer: 1 }] }])
      expect(() => system.canApplyLive({ ...world, ...invalid } as WorldDescription)).toThrow()
    // The existing colour-only predicate is unchanged. The new helper remembers
    // construction even if a caller previously misused the older predicate.
    expect(system.canApply({ ...world, seed: 8 })).toBe(true)
    system.apply({ ...world, seed: 8 })
    expect(system.canApplyLive({ ...world, seed: 8 })).toBe(false)
    expect(system.canApplyLive(world)).toBe(true)
  } finally {
    await system.dispose()
  }
  expect(system.canApplyLive(world)).toBe(false)
})
