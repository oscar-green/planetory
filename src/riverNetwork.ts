import type { Polylines } from './blueprint.js'

/** One entry per vertex in a solid blueprint's river polylines, including repeated junctions. */
export type RiverNetwork = {
  /** Next vertex downstream, or -1 at the end of the mapped channel. */
  downstream: Int32Array
  /** Last mapped vertex reached downstream. Vertices with the same outlet drain together. */
  outlet: Uint32Array
  /** Strahler order. Starts at one and rises when two or more highest-order tributaries meet. */
  order: Uint8Array
  /** Shreve magnitude, the number of mapped headwaters upstream including the vertex itself if it is a source. */
  magnitude: Uint32Array
}

/**
 * Trace a solid blueprint's drainage.rivers without changing the blueprint.
 * Joins use exact coordinate pairs. Indices point to the first occurrence of a
 * shared vertex. Cycles and channels that split downstream are unsupported.
 */
export function riverNetwork({ points, starts }: Polylines): RiverNetwork {
  const count = points.length / 2
  if (starts[0] !== 0 || starts.at(-1) !== count) throw new RangeError('Invalid river line offsets')
  const downstream = new Int32Array(count).fill(-1),
    pending = new Uint32Array(count),
    vertex = new Uint32Array(count)
  // Each tributary ends with a copy of the junction on the receiving line.
  // Match vertices, not line crossings or nearby points on opposite banks.
  const nodes = new Map<string, number>()
  for (let line = 1; line < starts.length; line++) {
    const start = starts[line - 1],
      end = starts[line]
    if (end < start || end > count) throw new RangeError('Invalid river line offsets')
    for (let i = start; i < end; i++) {
      const lon = points[2 * i],
        lat = points[2 * i + 1]
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new RangeError('Invalid river coordinates')
      const key = `${lon},${lat}`
      const node = nodes.get(key) ?? i
      if (node === i) nodes.set(key, i)
      vertex[i] = node
      if (i === start) continue
      const from = vertex[i - 1]
      if (downstream[from] === node) continue
      if (downstream[from] !== -1) throw new Error('River splits downstream')
      downstream[from] = node
      pending[node]++
    }
  }

  const order = new Uint8Array(count),
    tied = new Uint8Array(count),
    magnitude = new Uint32Array(count),
    queue = new Uint32Array(nodes.size)
  let tail = 0
  for (const i of nodes.values()) {
    if (pending[i]) continue
    order[i] = magnitude[i] = 1
    queue[tail++] = i
  }
  for (let k = 0; k < tail; k++) {
    const i = queue[k],
      j = downstream[i]
    if (j === -1) continue
    magnitude[j] += magnitude[i]
    // Wait for every incoming edge. Orders 1, 1, 2 yield 2 in any order.
    if (order[i] > order[j]) {
      order[j] = order[i]
      tied[j] = 0
    } else if (order[i] === order[j]) tied[j] = 1
    if (--pending[j] === 0) {
      order[j] += tied[j]
      queue[tail++] = j
    }
  }
  if (tail !== nodes.size) throw new Error('Cycle in river network')

  // Reverse the same traversal to label all tributaries from their outlets.
  const outlet = new Uint32Array(count)
  for (let k = tail - 1; k >= 0; k--) {
    const i = queue[k],
      j = downstream[i]
    outlet[i] = j === -1 ? i : outlet[j]
  }
  for (let i = 0; i < count; i++) {
    const j = vertex[i]
    if (i === j) continue
    downstream[i] = downstream[j]
    outlet[i] = outlet[j]
    order[i] = order[j]
    magnitude[i] = magnitude[j]
  }
  return { downstream, outlet, order, magnitude }
}
