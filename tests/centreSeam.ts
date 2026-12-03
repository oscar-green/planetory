type Pixels = { width: number; height: number; data: Uint8ClampedArray }

/** Extra centre discontinuity relative to a whole redraw of the very same frame. */
export function compareCentre(actual: Pixels, reference: Pixels) {
  const { width, height } = reference
  if (width < 2 || height < 1 || actual.width !== width || actual.height !== height)
    throw new Error('Seam images must have matching, nonempty dimensions')
  const columns = (image: Pixels) => {
    const values: number[] = []
    for (let x = 0; x < width - 1; x++) {
      let sum = 0
      for (let y = 0; y < height; y++) {
        const i = (y * width + x) * 4
        for (let k = 0; k < 3; k++) sum += Math.abs(image.data[i + k + 4] - image.data[i + k])
      }
      values.push(sum / height)
    }
    return values
  }
  const a = columns(actual),
    b = columns(reference),
    centre = Math.floor(width / 2) - 1,
    average = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length,
    mean = average(b)
  let error = 0,
    differingChannels = 0
  for (let y = 0; y < height; y++) {
    const i = (y * width + centre) * 4
    for (let k = 0; k < 3; k++) {
      // Signed gradients catch a tear even when it cancels a real picture edge.
      const jump = (image: Pixels) => image.data[i + k + 4] - image.data[i + k]
      error += Math.abs(jump(actual) - jump(reference))
    }
  }
  error /= height
  for (let i = 0; i < actual.data.length; i++) if (actual.data[i] !== reference.data[i]) differingChannels++
  const relative = (n: number, denominator: number) => (denominator ? n / denominator : n ? Infinity : 0)
  return {
    ratio: 1 + relative(error, mean),
    rawRatio: relative(a[centre], average(a)),
    referenceRatio: relative(b[centre], mean),
    peak: a.indexOf(Math.max(...a)),
    mean,
    centre: a[centre],
    referenceCentre: b[centre],
    error,
    differingChannels,
  }
}
