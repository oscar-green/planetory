// Fixed-resolution spherical regions; independent of the visible terrain and its mesh.

/** A unit vector in the planet's frame, as [x, y, z]. North is +y. */
export type Direction = readonly [number, number, number]
/** The spherical region layout: centroid or Voronoi. */
export type GridStyle = 'centroid' | 'voronoi'
/** A spherical region with its centre and indices of corners and neighbours. */
export type Cell = Readonly<{
  id: number
  center: Direction
  corners: readonly number[]
  neighbours: readonly number[]
  edgeNormals: readonly Direction[]
}>
/** Version of spherical region layout and addressing. */
export const TOPOLOGY_VERSION = 'icosphere-dual-v2' as const
/** A complete spherical grid with cells, corners, layout style and frequency. */
export type Topology = Readonly<{
  version: typeof TOPOLOGY_VERSION
  frequency: number
  level: number
  style: GridStyle
  cells: readonly Cell[]
  corners: readonly Direction[]
  edges: readonly (readonly [number, number])[]
}>
/** The three-dimensional vector dot product. */
export const dot = (a: Direction, b: Direction) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
/** The three-dimensional vector cross product. */
export const cross = (a: Direction, b: Direction): Direction => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
/** Subtract two three-dimensional vectors. */
export const subtract = (a: Direction, b: Direction): Direction => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/** Normalize a three-dimensional vector to unit length. */
export function unit(v: Direction): Direction {
  const length = Math.hypot(...v)
  if (!(length > 1e-12) || !Number.isFinite(length)) throw new Error('Invalid surface direction')
  return [v[0] / length, v[1] / length, v[2] / length]
}
/** Interpolate two direction vectors and normalize the result onto the sphere. */
export function blend(a: Direction, b: Direction, t: number): Direction {
  return unit([a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t])
}
/** Construct two tangent vectors at a unit direction. */
export function tangentFrame(n: Direction): readonly [Direction, Direction] {
  const tangent = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n))
  return [tangent, cross(n, tangent)]
}

/** Legacy level-based lab fixtures. New planet definitions store frequency explicitly. */
export function createTopology(level: number, style: GridStyle = 'centroid'): Topology {
  if (!Number.isInteger(level) || level < 2 || level > 4) throw new Error('Lab grid level must be 2, 3 or 4')
  return createSurfaceTopology(2 ** level, style)
}

/**
 * Canonical unit-sphere address space: N = 10 f² + 2, with twelve pentagons.
 * Powers of two retain the approved midpoint geometry and original cell ordering.
 * Other frequencies factor into midpoint splits followed by an integer barycentric
 * refinement. Shared edges are keyed by integer vertex IDs/weights, never float rounding.
 * `level` is a conservative tessellation tier, not the persistent address resolution.
 */
export function createSurfaceTopology(frequency: number, style: GridStyle = 'centroid'): Topology {
  if (!Number.isInteger(frequency) || frequency < 4 || frequency > 24) throw new Error('Surface frequency must be an integer from 4 to 24')
  const level = Math.ceil(Math.log2(frequency))
  let remaining = frequency
  let midpointLevels = 0
  while (remaining % 2 === 0) {
    midpointLevels++
    remaining /= 2
  }
  if (style !== 'centroid' && style !== 'voronoi') throw new Error('Invalid lab grid style')
  const t = (1 + Math.sqrt(5)) / 2
  const vertices: Direction[] = (
    [
      [-1, t, 0],
      [1, t, 0],
      [-1, -t, 0],
      [1, -t, 0],
      [0, -1, t],
      [0, 1, t],
      [0, -1, -t],
      [0, 1, -t],
      [t, 0, -1],
      [t, 0, 1],
      [-t, 0, -1],
      [-t, 0, 1],
    ] as Direction[]
  ).map(unit)
  let faces: [number, number, number][] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ]
  for (let step = 0; step < midpointLevels; step++) {
    const midpoints = new Map<string, number>()
    const midpoint = (a: number, b: number) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`
      const existing = midpoints.get(key)
      if (existing !== undefined) return existing
      const index = vertices.length
      vertices.push(blend(vertices[a], vertices[b], 0.5))
      midpoints.set(key, index)
      return index
    }
    faces = faces.flatMap(([a, b, c]) => {
      const ab = midpoint(a, b),
        bc = midpoint(b, c),
        ca = midpoint(c, a)
      return [
        [a, ab, ca],
        [b, bc, ab],
        [c, ca, bc],
        [ab, bc, ca],
      ] as [number, number, number][]
    })
  }
  if (remaining > 1) {
    const shared = new Map<string, number>()
    const refined: [number, number, number][] = []
    for (const [faceId, face] of faces.entries()) {
      const [a, b, c] = face
      const at = (i: number, j: number): number => {
        const weights = [remaining - i - j, i, j]
        const terms = face.map((id, k) => ({ id, weight: weights[k] })).filter(term => term.weight > 0)
        if (terms.length === 1) return terms[0].id
        terms.sort((left, right) => left.id - right.id)
        const key = terms.length === 2 ? `edge:${terms.map(term => `${term.id}:${term.weight}`).join(':')}` : `face:${faceId}:${i}:${j}`
        const old = shared.get(key)
        if (old !== undefined) return old
        const id = vertices.length
        vertices.push(
          unit(
            [0, 1, 2].map(
              k => (vertices[a][k] * weights[0] + vertices[b][k] * weights[1] + vertices[c][k] * weights[2]) / remaining,
            ) as unknown as Direction,
          ),
        )
        shared.set(key, id)
        return id
      }
      for (let i = 0; i < remaining; i++)
        for (let j = 0; j < remaining - i; j++) {
          refined.push([at(i, j), at(i + 1, j), at(i, j + 1)])
          if (i + j < remaining - 1) refined.push([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
        }
    }
    faces = refined
  }
  const incident: number[][] = vertices.map(() => [])
  const neighbours = vertices.map(() => new Set<number>())
  const primalEdges = new Map<string, number[]>()
  const corners = faces.map(([a, b, c], index) => {
    // Circumcentres produce alternating long/short dual edges on distorted triangles.
    // Normalised face centroids look much more regular, but are NOT Voronoi corners.
    let center =
      style === 'centroid'
        ? unit([
            vertices[a][0] + vertices[b][0] + vertices[c][0],
            vertices[a][1] + vertices[b][1] + vertices[c][1],
            vertices[a][2] + vertices[b][2] + vertices[c][2],
          ])
        : unit(cross(subtract(vertices[b], vertices[a]), subtract(vertices[c], vertices[a])))
    if (dot(center, vertices[a]) < 0) center = [-center[0], -center[1], -center[2]]
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      incident[u].push(index)
      neighbours[u].add(v)
      neighbours[v].add(u)
      const key = u < v ? `${u}:${v}` : `${v}:${u}`
      const adjacent = primalEdges.get(key) ?? []
      adjacent.push(index)
      primalEdges.set(key, adjacent)
    }
    return center
  })
  const cells = vertices.map((center, id): Cell => {
    const [x, y] = tangentFrame(center)
    const ordered = incident[id].sort(
      (a, b) => Math.atan2(dot(corners[a], y), dot(corners[a], x)) - Math.atan2(dot(corners[b], y), dot(corners[b], x)),
    )
    const edgeNormals = ordered.map((corner, i) => {
      const normal = unit(cross(corners[corner], corners[ordered[(i + 1) % ordered.length]]))
      return dot(normal, center) >= 0 ? normal : ([-normal[0], -normal[1], -normal[2]] as Direction)
    })
    return { id, center, corners: ordered, neighbours: [...neighbours[id]].sort((a, b) => a - b), edgeNormals }
  })
  const edges = [...primalEdges.values()].map((adjacent): readonly [number, number] => {
    if (adjacent.length !== 2) throw new Error('Non-manifold grid')
    return [adjacent[0], adjacent[1]]
  })
  return { version: TOPOLOGY_VERSION, frequency, level, style, cells, corners, edges }
}

/** Signed angular margin to the ACTUAL polygon edges, for either dual construction. */
export function boundaryClearance(_topology: Topology, cell: Cell, n: Direction): number {
  const direction = unit(n)
  return Math.asin(Math.max(-1, Math.min(1, ...cell.edgeNormals.map(normal => dot(direction, normal)))))
}
/** Test whether a direction lies within a spherical cell. */
export function containsDirection(cell: Cell, n: Direction, tolerance = 1e-12): boolean {
  return cell.edgeNormals.every(normal => dot(n, normal) >= -tolerance)
}
/** Nearest centre is only a broad phase. Polygon tests ensure the pick matches the drawn borders. */
export function cellAt(topology: Topology, direction: Direction): number {
  const n = unit(direction)
  let best = 0,
    score = -Infinity
  for (const cell of topology.cells) {
    const value = dot(n, cell.center)
    if (value > score + 1e-12) {
      score = value
      best = cell.id
    }
  }
  const candidate = topology.cells[best]
  // Strict interior cannot be shared. At edges/vertices, test all cells for stable lowest-ID ties.
  if (candidate.edgeNormals.every(normal => dot(n, normal) > 1e-10)) return best
  for (const cell of topology.cells) if (containsDirection(cell, n)) return cell.id
  throw new Error('Surface direction lies outside the closed grid')
}
/** Area of a spherical triangle on the unit sphere. */
export function triangleArea(a: Direction, b: Direction, c: Direction): number {
  return 2 * Math.atan2(Math.abs(dot(a, cross(b, c))), 1 + dot(a, b) + dot(b, c) + dot(c, a))
}
/** Compute a cell's spherical area on the unit sphere. */
export function cellArea(topology: Topology, cell: Cell): number {
  return cell.corners.reduce(
    (area, corner, i) =>
      area + triangleArea(cell.center, topology.corners[corner], topology.corners[cell.corners[(i + 1) % cell.corners.length]]),
    0,
  )
}
