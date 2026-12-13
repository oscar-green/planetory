import assert from 'node:assert/strict'
import { test } from 'vitest'
import { createBlueprint, riverNetwork, type Polylines } from '../src/index.js'

// Each letter names one exact point, repeated wherever lines join.
function lines(...paths: string[]): Polylines {
  const starts = [0]
  for (const path of paths) starts.push(starts.at(-1)! + path.length)
  const names = [...paths.join('')]
  return {
    points: Float32Array.from(names.flatMap(name => [(name.charCodeAt(0) - 97) / 10, 0])),
    values: new Float32Array(names.length),
    starts: Uint32Array.from(starts),
    tags: new Float32Array(paths.length),
  }
}

test('two balanced tributaries raise the order and share the downstream path at every copy of a junction', () => {
  // A tributary ends at c before the line continuing downstream from c appears.
  const network = riverNetwork(lines('ac', 'bcgh', 'dfg', 'ef'))
  assert.deepEqual([...network.downstream], [1, 4, 1, 4, 5, -1, 7, 4, 5, 7, 4])
  assert.deepEqual([...network.order], [1, 2, 1, 2, 3, 3, 1, 2, 3, 1, 2])
  assert.deepEqual([...network.magnitude], [1, 2, 1, 2, 4, 4, 1, 2, 4, 1, 2])
  assert.ok(network.outlet.every(i => i === 5))
})

test('a multi-way junction uses the highest incoming order and counts shared edges once', () => {
  for (const rivers of [lines('ae', 'be', 'cfez', 'df', 'ez'), lines('cfez', 'df', 'be', 'ae')]) {
    const { order, magnitude, outlet } = riverNetwork(rivers)
    assert.equal(order[outlet[0]], 2)
    assert.equal(magnitude[outlet[0]], 4)
  }
})

test('empty rivers, disconnected outlets and lines crossing the longitude seam', () => {
  assert.equal(riverNetwork(lines()).outlet.length, 0)
  const rivers = lines('ab', 'cd')
  rivers.points.set([3.14, 0, -3.14, 0, 3.14, 0.00001, -3.14, 0.00001])
  assert.deepEqual([...riverNetwork(rivers).outlet], [1, 1, 3, 3])
})

test('invalid lines cannot hang traversal or silently miscount headwaters', () => {
  assert.throws(() => riverNetwork(lines('abca')), /Cycle/)
  assert.throws(() => riverNetwork(lines('ab', 'ac')), /splits/)
  assert.throws(() => riverNetwork({ ...lines('ab'), starts: Uint32Array.of(0, 3, 2) }), /offsets/)
})

test('every mapped headwater on a generated planet contributes to exactly one outlet', () => {
  const blueprint = createBlueprint({ kind: 'continents', seed: 7 })
  assert.ok(blueprint.body === 'solid')
  const { rivers } = blueprint.drainage
  const { downstream, outlet, magnitude, order } = riverNetwork(rivers)
  const mouths = new Set(outlet)
  assert.ok(mouths.size > 1)
  let sources = 0
  for (const i of mouths) {
    assert.equal(downstream[i], -1)
    sources += magnitude[i]
  }
  assert.equal(sources, rivers.starts.length - 1)
  for (let i = 0; i < downstream.length; i++) {
    const next = downstream[i]
    if (next === -1) continue
    assert.equal(outlet[i], outlet[next])
    assert.ok(order[i] <= order[next] && magnitude[i] <= magnitude[next])
  }
})
