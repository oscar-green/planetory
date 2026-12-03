import assert from 'node:assert/strict'
import { test } from 'vitest'
import { newWorld, sampleGrid, type SolidBlueprint } from '../src/index.js'
import { prep, swapLines } from '../lab/viewer/wizard/draw.js'
import { cloudLevel, cloudQuantiles } from '../lab/viewer/wizard/fields.js'
import { Morpher } from '../lab/viewer/wizard/morph.js'
import { finish } from '../lab/viewer/wizard/art.js'
import { illustrateSteps, landShareOf } from '../lab/viewer/wizard/illustrate.js'
import { buildSketch, reuseSketch, sketchSteps, sketchStorms } from '../lab/viewer/wizard/sketch.js'

const angle = (a: readonly number[], b: readonly number[]) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))

test('more storminess keeps every storm where it was and only adds or swells them', () => {
  const calm = sketchStorms(1234, 0.4, 0.5),
    usual = sketchStorms(1234, 0.4, 1),
    stormy = sketchStorms(1234, 0.4, 2.2)
  assert.ok(calm.length < usual.length && usual.length < stormy.length, `${calm.length} < ${usual.length} < ${stormy.length}`)
  for (const [less, more] of [
    [calm, usual],
    [usual, stormy],
  ]) {
    for (const storm of less) {
      const same = more.find(s => angle(s.centre, storm.centre) < 1e-6)
      assert.ok(same, 'a storm stays on its spot as storminess rises')
      assert.ok(same.radius >= storm.radius)
    }
  }
  assert.deepEqual(sketchStorms(1234, 0.4, 1), usual, 'one seed, one set of storms')
  assert.equal(sketchStorms(1234, 0, 2.2).length, 0, 'no cloud, no storms')
})

test('a sketch rebuilt for other weather keeps its surface and changes only its weather', () => {
  const morpher = new Morpher()
  const world = newWorld('continents', 7)
  const sketch = buildSketch(world, morpher)
  const overcast = reuseSketch(sketch, { ...world, cloudCover: 0.85, storms: 2.2 })!
  assert.ok(overcast, 'weather alone is rebuilt from the sketch on hand')
  assert.equal(overcast.traced, sketch.traced, 'the traced surface lines are the same lines')
  assert.equal((overcast.blueprint as SolidBlueprint).drainage, (sketch.blueprint as SolidBlueprint).drainage)
  assert.ok((overcast.blueprint as SolidBlueprint).weather.storms.length > (sketch.blueprint as SolidBlueprint).weather.storms.length)
  assert.equal(reuseSketch(sketch, { ...world, seed: 8 }), undefined, 'another surface is sketched anew')
})

test('every sketched river runs on land to the sea or into another river', () => {
  const b = buildSketch(newWorld('continents', 7), new Morpher()).blueprint as SolidBlueprint
  const { rivers } = b.drainage
  assert.ok(rivers.starts.length - 1 > 5, 'a continental world has rivers')
  const at = (k: number): [number, number, number] => {
    const lon = rivers.points[k * 2],
      lat = rivers.points[k * 2 + 1]
    return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]
  }
  const count = rivers.starts.length - 1
  const texel = Math.PI / b.height.height
  const riverOf = (k: number) => {
    let i = 0
    while (rivers.starts[i + 1] <= k) i++
    return i
  }
  /** Within a texel of a point of another river: where a tributary joins. */
  const meets = (k: number, self: number) => {
    for (let j = 0; j < rivers.values.length; j++) if (riverOf(j) !== self && angle(at(j), at(k)) < texel * 1.5) return true
    return false
  }
  let atSea = 0,
    joined = 0
  for (let i = 0; i < count; i++) {
    const last = rivers.starts[i + 1] - 1
    const mouth = sampleGrid(b.height, at(last))
    // Every point but the mouth and the step into it.
    for (let k = rivers.starts[i]; k < last - 1; k++) assert.ok(sampleGrid(b.height, at(k)) > b.seaLevel - 0.02, `river ${i} runs on land`)
    if (mouth <= b.seaLevel) atSea++
    else if (meets(last, i)) joined++
  }
  assert.ok(atSea > 0, 'rivers reach the sea')
  assert.equal(atSea + joined, count, `${atSea} at the sea and ${joined} joining of ${count}`)
})

test('a swap keeps the lines both sides share and grows only the new ones', () => {
  const line = (lon: number, tag = 0) => ({ points: [lon, 0, lon + 0.1, 0.05, lon + 0.2, 0.1], tag })
  const set = (lines: { points: number[]; tag: number }[]) => {
    const starts = [0]
    for (const l of lines) starts.push(starts[starts.length - 1] + l.points.length / 2)
    return prep({
      points: Float32Array.from(lines.flatMap(l => l.points)),
      values: new Float32Array(starts[starts.length - 1]),
      starts: Uint32Array.from(starts),
      tags: Float32Array.from(lines.map(l => l.tag)),
    })
  }
  const from = set([line(0), line(1), line(2)]),
    to = set([line(1), line(2), line(3)])
  const swap = swapLines(from, to)!
  assert.deepEqual([...swap.grow!], [0, 0, 1], 'only the new line grows in')
  assert.equal(swap.swap!.count, 1, 'only the lost line gives way')
  assert.equal(swapLines(from, set([line(0), line(1), line(2)])), undefined, 'the same lines need no swap')
})

test('more cloud cover draws more cloud, from almost none to nearly all', () => {
  const potential = Float32Array.from({ length: 6000 }, (_, i) => Math.sin(i * 12.9898) * 1.7)
  const q = cloudQuantiles(potential)
  const share = (cover: number) => potential.filter(v => v > cloudLevel(q, cover)).length / potential.length
  const covers = [0, 0.12, 0.17, 0.4, 0.85, 1]
  const shares = covers.map(share)
  for (let k = 1; k < shares.length; k++) assert.ok(shares[k] >= shares[k - 1], `cover ${covers[k]} draws no less than ${covers[k - 1]}`)
  assert.ok(shares[1] < 0.1, 'clear skies keep only wisps')
  assert.ok(shares[4] > 0.9, 'overcast closes in')
})

const illustration = (world: ReturnType<typeof newWorld>) => finish(illustrateSteps(world))
/** Land texels of a solid illustration, and their share by area. */
function landOf(world: ReturnType<typeof newWorld>) {
  const b = illustration(world)
  if (b.body !== 'solid') throw new Error('solid world expected')
  const { width: w, height: h, data } = b.height
  const land = new Set<number>()
  let area = 0,
    all = 0
  for (let y = 0; y < h; y++) {
    const c = Math.cos(((y + 0.5) / h - 0.5) * Math.PI)
    for (let x = 0; x < w; x++) {
      all += c
      if (data[y * w + x] > b.seaLevel) {
        land.add(y * w + x)
        area += c
      }
    }
  }
  return { b, land, share: area / all }
}

test('a lower sea illustrates more land, and keeps every coast it had above water', () => {
  const world = newWorld('continents', 7)
  const usual = landOf(world),
    more = landOf({ ...world, seaLevel: 0.3 })
  assert.ok(Math.abs(usual.share - landShareOf(usual.b.seaLevel)) < 0.01, `land ${usual.share} for sea ${usual.b.seaLevel}`)
  assert.ok(more.share > usual.share + 0.1)
  for (const i of usual.land) assert.ok(more.land.has(i), 'land stays land as the sea falls')
})

test('an illustration has the chosen plates, and more plates keep the plates there were', () => {
  const world = newWorld('continents', 7)
  const few = illustration({ ...world, plates: 8 }),
    many = illustration({ ...world, plates: 12 })
  if (few.body !== 'solid' || many.body !== 'solid') throw new Error('solid world expected')
  assert.equal(few.plates.count, 8)
  assert.equal(many.plates.count, 12)
  assert.deepEqual([...many.plates.centre.slice(0, 24)], [...few.plates.centre])
  const owners = new Set(many.plates.owner)
  assert.equal(owners.size, 12, 'every plate owns ground')
})

test('a warmer world illustrates warmer and with less snow', () => {
  const world = newWorld('continents', 7)
  const snow = (w: typeof world) => {
    const b = illustration(w)
    if (b.body !== 'solid') throw new Error('solid world expected')
    let sum = 0,
      t = 0
    for (let i = 0; i < b.climate.temperature.data.length; i++) {
      sum += b.climate.biomes.data[i * 7]
      t += b.climate.temperature.data[i]
    }
    return { snow: sum, mean: t / b.climate.temperature.data.length }
  }
  const cold = snow({ ...world, warmth: 0.5 }),
    warm = snow({ ...world, warmth: 1.2 })
  assert.ok(warm.mean > cold.mean)
  assert.ok(warm.snow < cold.snow)
})

test('a gas giant illustrates its own bands and storms', () => {
  const world = newWorld('giant', 7)
  const b = illustration({ ...world, stormCount: 3 })
  if (b.body !== 'gas') throw new Error('gas world expected')
  assert.equal(b.storms.length, 3)
  assert.ok(b.jets.length >= b.bands, `${b.jets.length} jets for ${b.bands} bands`)
})

test('a sketch built in steps is the sketch built at once', () => {
  const world = newWorld('continents', 11)
  const steps = sketchSteps(world, new Morpher())
  let count = 0
  let step = steps.next()
  while (!step.done) {
    count++
    step = steps.next()
  }
  assert.ok(count >= 8, `${count} steps`)
  const once = buildSketch(world, new Morpher())
  assert.deepEqual(step.value.traced, once.traced)
  assert.deepEqual(step.value.art, once.art)
})
