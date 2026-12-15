import { test, expect } from 'vitest'
import { Euler, Quaternion, Vector3 } from 'three'
import { resolveWorld } from 'planetory'
import { FRAMINGS, defaults, preparationKey, readSettings, settingsQuery, shownWorld } from '../lab/viewer/settings.js'
import { changeSolar, seekSun, solarFrame, solarMotion } from '../lab/viewer/solar.js'

test('solar playback is a live view setting and paused links retain both phases', () => {
  const state = readSettings('?kind=continents&seed=1&time=18&play=0&orbit=1&day=8&follow=1&year=5&spinOffset=0.1&orbitOffset=0.2')
  expect(state.problem).toBeUndefined()
  expect(state.solar).toEqual({ orbit: true, day: 8, follow: true, year: 5, spinOffset: 0.1, orbitOffset: 0.2 })
  expect(readSettings(settingsQuery(state).toString())).toEqual(state)
  expect(preparationKey(state)).toBe(preparationKey(defaults()))
  expect(readSettings('?day=0&year=Infinity').solar).toMatchObject({ day: 1, year: 12 })
})

test('normal spin and light are unchanged until playback switches on, and period edits keep both phases', () => {
  const state = defaults(),
    r = resolveWorld(state.world),
    frame = solarFrame()
  state.time = 254.8
  frame.update(r, state.solar, state.time)
  const expected = new Quaternion().setFromEuler(new Euler(r.axisTilt, r.spinPhase + state.time * r.spinRate, r.axisLongitude, 'ZXY'))
  expect(frame.orientation.angleTo(expected)).toBeCloseTo(0, 6)
  expect(frame.sun.toArray()).toEqual(r.sunDirection)
  changeSolar(state, r, { follow: true, orbit: true })
  frame.update(r, state.solar, state.time)
  expect(frame.orientation.angleTo(expected)).toBeCloseTo(0, 6)
  expect(
    frame.cameraTurn
      .clone()
      .multiply(new Quaternion(...state.orientation).invert())
      .angleTo(new Quaternion()),
  ).toBeCloseTo(0, 6)
  state.time += 193
  const before = solarMotion(state.solar, state.time)
  changeSolar(state, r, { day: 15.5, year: 365.25 })
  const after = solarMotion(state.solar, state.time)
  expect(after.spin).toBeCloseTo(before.spin, 10)
  expect(after.orbit).toBeCloseTo(before.orbit, 10)
})

test('the sun returns over the same equatorial point after one solar day and circles in one year', () => {
  const state = readSettings('?kind=continents&seed=1&axisTilt=0&sunElevation=0&orbit=1&day=10&year=4&follow=1')
  const r = resolveWorld(state.world),
    frame = solarFrame()
  frame.update(r, state.solar, 0)
  const original = frame.sun.clone()
  frame.update(r, state.solar, 10)
  expect(frame.sun.dot(original)).toBeCloseTo(0)
  expect(frame.sun.clone().applyQuaternion(frame.cameraTurn.clone().invert()).dot(original)).toBeCloseTo(1)
  frame.update(r, state.solar, 20)
  expect(frame.sun.dot(original)).toBeCloseTo(-1)
  frame.update(r, state.solar, 40)
  expect(frame.sun.dot(original)).toBeCloseTo(1)
})

test('sunrise and sunset cross the tracked spot in opposite directions, even in a tilted, rotated view', () => {
  const state = readSettings('?kind=continents&seed=1&axisTilt=14&follow=1&orbit=1&time=55&view=close&q=0,0.6,0,0.8')
  const r = resolveWorld(shownWorld(state)),
    frame = solarFrame(),
    centre = FRAMINGS[state.view].centre
  const [x, y] = centre
  const light = (dt: number) => {
    frame.update(r, state.solar, state.time + dt)
    return new Vector3(x, y, Math.sqrt(1 - x * x - y * y))
      .applyQuaternion(new Quaternion(...state.orientation).invert())
      .applyQuaternion(frame.cameraTurn)
      .dot(frame.sun)
  }
  for (const evening of [false, true]) {
    expect(seekSun(state, r, centre, evening)).toBe(true)
    expect(light(0)).toBeCloseTo(0, 9)
    expect(Math.sign(light(0.1))).toBe(evening ? -1 : 1)
    expect(Math.sign(light(-0.1))).toBe(evening ? 1 : -1)
  }
})

test('polar day or night leaves the phase alone', () => {
  const state = readSettings('?kind=ice&seed=1&axisTilt=0&sunElevation=30&follow=1')
  const r = resolveWorld(state.world)
  expect(seekSun(state, r, [0, 1], false)).toBe(false)
  expect(state.solar.spinOffset).toBe(0)
})

test('switching out of surface tracking after a seek keeps the same terrain in view', () => {
  const state = readSettings('?kind=continents&seed=1&time=210')
  const r = resolveWorld(state.world),
    frame = solarFrame()
  const view = () => {
    frame.update(r, state.solar, state.time)
    return new Quaternion(...state.orientation).multiply(frame.cameraTurn.clone().invert()).multiply(frame.orientation)
  }
  const start = view()
  changeSolar(state, r, { follow: true })
  expect(seekSun(state, r, [0, 0], true)).toBe(true)
  expect(view().angleTo(start)).toBeCloseTo(0, 6)
  changeSolar(state, r, { follow: false })
  expect(view().angleTo(start)).toBeCloseTo(0, 6)
})

test('the seasons follow axis tilt regardless of the seed', () => {
  const state = readSettings('?kind=continents&seed=4&axisTilt=30&orbit=1&year=4')
  const r = resolveWorld(state.world),
    frame = solarFrame()
  const pole = new Vector3(0, 1, 0).applyEuler(new Euler(r.axisTilt, 0, r.axisLongitude, 'ZXY'))
  const latitude = (time: number) => {
    frame.update(r, state.solar, time)
    return frame.sun.dot(pole)
  }
  expect(Math.hypot(latitude(0), latitude(state.solar.day))).toBeCloseTo(0.5, 6)
  expect(latitude(2 * state.solar.day)).toBeCloseTo(-latitude(0), 6)
})
