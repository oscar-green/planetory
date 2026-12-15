import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { newWorld } from '../src/index.js'
import { PLANET_FEATURES } from '../lab/viewer/dev.js'
import { identityOrientation, readOrientation, turnOrientation } from '../lab/viewer/orientation.js'
import { copySettings, defaults, frameQuery, preparationKey, readSettings, settingsQuery } from '../lab/viewer/settings.js'

test('viewer settings round-trip through the address bar, naming the world and omitting view defaults', () => {
  // An address without a world opens the wizard, so the editor's address always names one.
  assert.equal(settingsQuery(defaults()).toString(), 'kind=continents&seed=1')
  const initial = readSettings('?kind=continents&seed=1')
  assert.equal(initial.playing, true)
  assert.equal(initial.speed, 3)
  const paused = { ...initial, playing: false }
  assert.deepEqual(readSettings(settingsQuery(paused).toString()), paused)
  const state = readSettings(
    '?kind=giant&style=violet&seed=420&bands=14&c.band1=ff8800&rings=1.3:2:0.6:c8b89a&view=close&time=350.25&speed=300&play=1&quality=low&q=0,0.6,0,0.8&zoom=2&off=air,rivers&p.erosionStrength=0.25&p.exposure=2',
  )
  assert.equal(state.problem, undefined)
  // The clock is kept only while paused: the address stays still while the planet plays.
  assert.equal(state.time, 350.25)
  assert.equal(settingsQuery(state).has('time'), false)
  assert.deepEqual(readSettings(settingsQuery(state).toString()), { ...state, time: 0 })
  const still = { ...state, playing: false }
  assert.deepEqual(readSettings(settingsQuery(still).toString()), still)
  assert.equal(state.world.kind, 'giant')
  assert.equal(state.world.bands, 14)
  assert.equal(state.world.colors?.band1, '#ff8800')
  assert.equal(state.world.rings?.length, 1)
  assert.equal(state.zoom, 2)
  assert.deepEqual(state.off, ['rivers', 'air'])
  assert.equal(settingsQuery({ ...defaults(), world: newWorld('continents', 1) }).toString(), 'kind=continents&seed=1')
})

test('Max survives share links and reaches the renderer without changing the saved world', () => {
  const max = readSettings('?kind=continents&seed=1&quality=max')
  assert.equal(max.quality, 'max')
  assert.deepEqual(max.world, defaults().world)
  assert.equal(settingsQuery(max).get('quality'), 'max')
  assert.equal(new URLSearchParams(frameQuery(max)).get('quality'), 'max')
  assert.notEqual(preparationKey(max), preparationKey(defaults()))
  assert.equal(readSettings('?quality=unknown').quality, 'high')
})

test('a broken world in the address falls back to the default and says why', () => {
  const state = readSettings('?kind=continents&seed=1&seaLevel=9&zoom=Infinity&view=bad&off=all&p.haze=100')
  assert.match(state.problem!, /seaLevel must be a number/)
  assert.deepEqual(state.world, defaults().world)
  assert.equal(state.zoom, 1)
  assert.equal(state.view, 'globe')
  assert.deepEqual(
    state.off,
    PLANET_FEATURES.map(f => f.id),
  )
  assert.deepEqual(state.parameters, { haze: 2 })
})

test('copy settings is plain text naming only changed fields', () => {
  assert.equal(copySettings(defaults()), 'Planetory: all defaults.')
  const text = copySettings(readSettings('?kind=ice&seed=3&seaLevel=0.4&c.ocean=204060&view=night&p.exposure=2'))
  assert.equal(
    text,
    'Planetory\nkind: ice\nseed: 3\nSea level: 0.4\nDeep sea colour: #204060\nview: night\nSun exposure (exposure): 2 × default',
  )
})

test('live edits keep the prepared frame; generator edits need a new one', () => {
  const base = readSettings('?kind=continents&seed=5')
  const key = preparationKey(base)
  for (const live of [
    'lava=0.6',
    'moons=3',
    'axisTilt=40',
    'c.lava=ff0000&c.cities=00ff00',
    'c.sun=ffd0a0',
    'rings=1.3:2:0.6:c8b89a',
    'c.clouds=ff0000',
    'c.air=ff0000&airDensity=1.5',
    'c.forest=ff0000&c.snow=00ff00',
  ])
    assert.equal(preparationKey(readSettings(`?kind=continents&seed=5&${live}`)), key, live)
  for (const rebuilt of ['seed=6', 'seaLevel=0.6', 'warmth=0.6', 'quality=low', 'off=weather', 'p.snow=0.5', 'sky=0'])
    assert.notEqual(preparationKey(readSettings(`?kind=continents&${rebuilt.startsWith('seed') ? '' : 'seed=5&'}${rebuilt}`)), key, rebuilt)
  assert.equal(preparationKey({ ...base, time: 9999, zoom: 3, orientation: [0, 1, 0, 0] }), key)
})

test('preparation keys survive history navigation after editing fields out of schema order', () => {
  const base = defaults()
  base.world.moisture = 0.6
  base.world.warmth = 0.8
  const replay = readSettings(settingsQuery(base).toString())
  assert.deepEqual(replay.world, base.world)
  assert.equal(preparationKey(replay), preparationKey(base))
})

test('orientation sharing normalizes valid quaternions and rejects degenerate inputs', () => {
  for (const q of ['', '0,0,0,0', 'NaN,0,0,1', 'Infinity,0,0,1', '1,2,3']) assert.deepEqual(readOrientation(q), identityOrientation())
  assert.ok(new Quaternion(...readOrientation('0,-6,0,-8')).angleTo(new Quaternion(0, 0.6, 0, 0.8)) < 1e-7)
  let orientation = turnOrientation(identityOrientation(), 74, -123, 350)
  orientation = turnOrientation(orientation, -42, 17, 350)
  const replay = readSettings(settingsQuery({ ...defaults(), orientation }).toString())
  assert.ok(new Quaternion(...orientation).angleTo(new Quaternion(...replay.orientation)) < 0.00003)
  assert.match(copySettings({ ...defaults(), orientation }), /orientation \(quaternion\):/)
  // A shared link reads back to the same text.
  const shared = settingsQuery(replay).toString()
  assert.equal(settingsQuery(readSettings(shared)).toString(), shared)
})

test('screen turns scale with radius, cross poles, and turn the way the pointer moves', () => {
  const first = turnOrientation(identityOrientation(), 30, 0, 300)
  assert.ok(Math.abs(new Quaternion(...first).angleTo(new Quaternion()) - 0.1) < 1e-10)
  assert.deepEqual(turnOrientation(identityOrientation(), 60, 0, 600), first)
  let pole = identityOrientation()
  for (let i = 0; i < 40; i++) pole = turnOrientation(pole, 0, (Math.PI * 300) / 20, 300)
  assert.ok(new Quaternion(...pole).angleTo(new Quaternion()) < 1e-7)
  assert.ok(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...first)).x > 0)
  assert.ok(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...turnOrientation(identityOrientation(), 0, 30, 300))).y < 0)
})
