import assert from 'node:assert/strict'
import { test } from 'vitest'
import { AIR_LUT, airOptics, buildAirTables, packAirTables, validAirTables } from '../src/surface/airTables.js'

const earth = airOptics({ scatter: [0.28, 0.55, 1], twilight: [1, 0.48, 0.2], density: 1, height: 0.022, aerosol: 'earth' })
const tables = buildAirTables(earth)
const { disk, ring, phi, theta, ground } = AIR_LUT

function lut(i: number, j: number, k: number) {
  const at = ((k * phi + j) * (disk + ring) + i) * 4
  return Array.from(tables.lut.subarray(at, at + 4))
}

test('air scattering tables are finite, non-negative and transmit at most all light', () => {
  for (const value of tables.lut) assert.ok(Number.isFinite(value) && value >= 0)
  for (let i = 3; i < tables.lut.length; i += 4) assert.ok(tables.lut[i] <= 1)
  assert.ok(validAirTables(packAirTables(tables)), 'Packed half floats pass the worker reply validation')
})

test('air scattering tables light the sun side of the limb and leave the planet shadow dark', () => {
  // Sun perpendicular to the view: the sun-side limb is lit and blue-tinted;
  // the far side of the ring lies in the planet's shadow.
  const lit = lut(disk + 2, 0, Math.floor((theta - 1) / 2)),
    shadowed = lut(disk + 2, phi - 1, Math.floor((theta - 1) / 2))
  assert.ok(lit[2] > lit[0])
  assert.ok(shadowed[0] + shadowed[1] + shadowed[2] < (lit[0] + lit[1] + lit[2]) * 0.05)
})

test('air scattering tables give a zenith sun the authored ground colour and no sun below the horizon', () => {
  const zenith = Array.from(tables.ground.subarray((ground - 1) * 4, ground * 4 - 1)),
    below = Array.from(tables.ground.subarray(4, 7))
  zenith.forEach(channel => assert.ok(Math.abs(channel - 1) < 1e-5))
  below.forEach(channel => assert.equal(channel, 0))
})
