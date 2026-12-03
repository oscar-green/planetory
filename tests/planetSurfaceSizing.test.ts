import assert from 'node:assert/strict'
import { test } from 'vitest'
import { createHash } from 'node:crypto'
import { createPlanetTopology, surfaceSizing } from '../src/generator/sizing.js'
import { blend, cellArea, containsDirection, createSurfaceTopology } from '../src/generator/topology.js'

test('region area follows radius squared, preserving the 642-region reference', () => {
  for (const [radius, count] of [
    [0.5, 162],
    [0.75, 362],
    [1, 642],
    [1.25, 1002],
    [1.5, 1442],
    [2, 2562],
    [3, 5762],
  ]) {
    const sizing = surfaceSizing(radius)
    assert.equal(sizing.regionCount, count)
    assert.ok(Math.abs(sizing.meanWidthRatio - 1) < 0.006)
    assert.equal(createPlanetTopology(radius).cells.length, count)
  }
  for (const radius of [NaN, Infinity, 0, -1, 0.49, 3.01]) assert.throws(() => surfaceSizing(radius))
})

test('all supported frequencies form closed, deterministic, near-regular spherical regions', () => {
  for (let frequency = 4; frequency <= 24; frequency++) {
    const grid = createSurfaceTopology(frequency)
    assert.equal(grid.cells.length, 10 * frequency ** 2 + 2)
    assert.equal(grid.cells.filter(cell => cell.neighbours.length === 5).length, 12)
    assert.ok(grid.cells.every(cell => cell.neighbours.length === 5 || cell.neighbours.length === 6))
    let total = 0
    for (const cell of grid.cells) {
      assert.ok(containsDirection(cell, cell.center))
      assert.equal(cell.corners.length, cell.neighbours.length)
      for (const id of cell.neighbours) assert.ok(grid.cells[id].neighbours.includes(cell.id))
      for (let edge = 0; edge < cell.corners.length; edge++) {
        const midpoint = blend(grid.corners[cell.corners[edge]], grid.corners[cell.corners[(edge + 1) % cell.corners.length]], 0.5)
        assert.ok(containsDirection(cell, midpoint, 1e-10))
      }
      const lengths = cell.corners.map((corner, i) =>
        Math.hypot(...grid.corners[corner].map((v, k) => v - grid.corners[cell.corners[(i + 1) % cell.corners.length]][k])),
      )
      assert.ok(Math.max(...lengths) / Math.min(...lengths) < 1.23, `Irregular cell at frequency ${frequency}`)
      total += cellArea(grid, cell)
    }
    assert.ok(Math.abs(total - 4 * Math.PI) < 1e-8)
  }
  assert.deepEqual(createSurfaceTopology(12), createSurfaceTopology(12))
})

test('reference topology keeps the approved geometry and region ordering', () => {
  const { cells, corners, edges } = createSurfaceTopology(8)
  assert.equal(
    createHash('sha256').update(JSON.stringify({ cells, corners, edges })).digest('hex'),
    '5af3944e5448f7ab279647909ac9929ffe90ab6b8b219d3566d45259bd311bf7',
  )
})
