import { Euler, Quaternion, Vector3 } from 'three'
import type { ResolvedWorld } from 'planetory'
import type { Settings } from './settings.js'

const turn = 2 * Math.PI
const wrap = (turns: number) => turns - Math.floor(turns)

export const solarDefaults = {
  orbit: false,
  follow: false,
  day: 60,
  year: 12,
  // Offsets in turns keep a change of period from moving the light or terrain.
  spinOffset: 0,
  orbitOffset: 0,
}
export type Solar = typeof solarDefaults
export const solarLimits = { day: 86400, year: 10000 }

export function solarMotion(s: Solar, time: number) {
  const days = time / s.day
  const orbit = s.orbit ? wrap(days / s.year + s.orbitOffset) : 0
  // One extra turn per orbit makes "day" a mean solar day, even for short years.
  return { orbit, spin: wrap(days + orbit + s.spinOffset) }
}

function axis(r: ResolvedWorld, pole = new Vector3(), angles = new Euler()) {
  return pole.set(0, 1, 0).applyEuler(angles.set(r.axisTilt, 0, r.axisLongitude, 'ZXY'))
}

/** Change reference frames without losing the point the camera is looking at. */
export function changeSolar(state: Settings, r: ResolvedWorld, change: Partial<Solar>) {
  const { solar: old, time } = state
  const next = { ...old, ...change }
  const motion = solarMotion(old, time)
  const nativeSpin = wrap((time * r.spinRate) / turn)
  const spin = old.follow || old.orbit ? motion.spin : nativeSpin
  // In the tracking frame spin cancels out. On leaving the preview the
  // planet returns to its authored spin, so compensate that change too.
  const before = old.follow ? 0 : spin
  const after = next.follow ? 0 : next.orbit ? spin : nativeSpin
  if (before !== after) {
    const rotation = new Quaternion().setFromAxisAngle(axis(r), (before - after) * turn)
    state.orientation = new Quaternion(...state.orientation).multiply(rotation).normalize().toArray()
  }
  const orbit = next.orbit ? motion.orbit : 0
  next.orbitOffset = next.orbit ? wrap(orbit - time / next.day / next.year) : 0
  next.spinOffset = next.follow || next.orbit ? wrap(spin - time / next.day - orbit) : 0
  state.solar = next
}

/**
 * Undo the renderer's axisLongitude roll before projecting the authored
 * light into the orbital plane, so only axisTilt sets the seasons.
 * A polar light has no preferred longitude.
 */
function orbitSun(sun: Vector3, r: ResolvedWorld, phase: number) {
  const c = Math.cos(r.axisLongitude),
    s = Math.sin(r.axisLongitude)
  const x = c * sun.x + s * sun.y
  const start = Math.hypot(x, sun.z) < 1e-8 ? 0 : Math.atan2(x, sun.z)
  const angle = start + phase * turn
  sun.set(c * Math.sin(angle), s * Math.sin(angle), Math.cos(angle))
}

/** The renderer reads these same objects on every update. */
export function solarFrame() {
  const sun = new Vector3(),
    orientation = new Quaternion(),
    cameraTurn = new Quaternion()
  const angles = new Euler(0, 0, 0, 'ZXY'),
    pole = new Vector3()
  function update(r: ResolvedWorld, solar: Solar, time: number) {
    sun.set(...r.sunDirection)
    cameraTurn.identity()
    let angle = time * r.spinRate
    if (r.world.kind !== 'star' && (solar.follow || solar.orbit)) {
      const { orbit, spin } = solarMotion(solar, time)
      if (solar.orbit) orbitSun(sun, r, orbit)
      angle = spin * turn
      if (solar.follow) cameraTurn.setFromAxisAngle(axis(r, pole, angles), angle)
    }
    orientation.setFromEuler(angles.set(r.axisTilt, r.spinPhase + angle, r.axisLongitude))
  }
  return { sun, orientation, cameraTurn, update }
}

/** Turn a tracked point to the morning or evening terminator. Polar day/night has no crossing. */
export function seekSun(state: Settings, r: ResolvedWorld, [cx, cy]: readonly number[], evening: boolean) {
  const { solar, time } = state
  const { orbit, spin } = solarMotion(solar, time)
  const normal = axis(r)
  const sun = new Vector3(...r.sunDirection)
  if (solar.orbit) orbitSun(sun, r, orbit)
  const ground = new Vector3(cx, cy, Math.sqrt(1 - cx * cx - cy * cy)).applyQuaternion(new Quaternion(...state.orientation).invert())
  // Light at spin angle a is constant + x cos(a) + y sin(a).
  const constant = ground.dot(normal) * sun.dot(normal)
  const x = ground.dot(sun) - constant
  const y = ground.crossVectors(normal, ground).dot(sun)
  const amplitude = Math.hypot(x, y)
  if (amplitude <= Math.abs(constant)) return false
  const noon = Math.atan2(y, x)
  const halfDay = Math.acos(-constant / amplitude)
  solar.spinOffset = wrap(solar.spinOffset - spin + (noon + (evening ? halfDay : -halfDay)) / turn)
  return true
}
