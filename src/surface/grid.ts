/** Grid helpers shared by the worker's land maps and settlement map. Pure typed-array arithmetic. */

/** A binary min-heap of integer items keyed by numbers. */
export class MinHeap {
  keys: Float64Array
  items: Int32Array
  size = 0
  constructor(capacity: number) {
    this.keys = new Float64Array(capacity)
    this.items = new Int32Array(capacity)
  }
  push(key: number, item: number) {
    let i = this.size++
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.keys[parent] <= key) break
      this.keys[i] = this.keys[parent]
      this.items[i] = this.items[parent]
      i = parent
    }
    this.keys[i] = key
    this.items[i] = item
  }
  pop(): number {
    const top = this.items[0]
    const key = this.keys[--this.size],
      item = this.items[this.size]
    let i = 0
    for (;;) {
      let child = i * 2 + 1
      if (child >= this.size) break
      if (child + 1 < this.size && this.keys[child + 1] < this.keys[child]) child++
      if (this.keys[child] >= key) break
      this.keys[i] = this.keys[child]
      this.items[i] = this.items[child]
      i = child
    }
    this.keys[i] = key
    this.items[i] = item
    return top
  }
}

/**
 * Separable box blur applied twice (close to a Gaussian): longitude wraps, rows clamp at the
 * poles. The vertical pass runs row by row with a running sum per column, which reads memory in
 * order; each column's sums are taken in the same order as a column-by-column pass.
 */
export function blur(source: Float32Array, width: number, height: number, radius: number) {
  const a = new Float32Array(source.length),
    b = new Float32Array(source.length),
    sums = new Float64Array(width),
    span = radius * 2 + 1
  const row = (y: number) => Math.max(0, Math.min(height - 1, y)) * width
  // Both passes use the same wrapping window. Read the source directly
  // on the first pass, before the vertical pass fills the result.
  const addColumn = new Int32Array(width),
    removeColumn = new Int32Array(width)
  for (let x = 0; x < width; x++) {
    addColumn[x] = (x + radius + 1) % width
    removeColumn[x] = (x - (radius % width) + width) % width
  }
  for (let pass = 0; pass < 2; pass++) {
    const input = pass === 0 ? source : a
    for (let y = 0; y < height; y++) {
      const r = y * width
      let sum = 0
      for (let k = -radius; k <= radius; k++) sum += input[r + (((k % width) + width) % width)]
      for (let x = 0; x < width; x++) {
        b[r + x] = sum / span
        sum += input[r + addColumn[x]] - input[r + removeColumn[x]]
      }
    }
    sums.fill(0)
    for (let k = -radius; k <= radius; k++) {
      const r = row(k)
      for (let x = 0; x < width; x++) sums[x] += b[r + x]
    }
    for (let y = 0; y < height; y++) {
      const out = y * width,
        add = row(y + radius + 1),
        remove = row(y - radius)
      for (let x = 0; x < width; x++) {
        a[out + x] = sums[x] / span
        sums[x] += b[add + x] - b[remove + x]
      }
    }
  }
  return a
}
