import { describe, expect, it } from 'vitest'
import { compareCentre } from './centreSeam.js'

function picture(edge = 0) {
  const width = 64,
    height = 32,
    data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      data.fill(20 + x + y + (x >= width / 2 ? edge : 0), i, i + 3)
      data[i + 3] = 255
    }
  return { width, height, data }
}

describe('whole-reference centre seam', () => {
  it('accepts a real picture edge that fails the old image-average measure', () => {
    const frame = picture(60),
      sample = compareCentre(frame, frame)
    expect(sample.rawRatio).toBeGreaterThan(2.5)
    expect(sample.ratio).toBe(1)
    expect(sample.differingChannels).toBe(0)
  })
  it('rejects a mismatched half, including one that cancels a natural edge', () => {
    expect(compareCentre(picture(60), picture()).ratio).toBeGreaterThan(2.5)
    expect(compareCentre(picture(), picture(60)).ratio).toBeGreaterThan(2.5)
  })
  it('does not hide a discontinuity in a flat reference', () => {
    const frame = picture()
    frame.data.fill(50)
    expect(compareCentre(frame, frame).ratio).toBe(1)
    expect(compareCentre(picture(60), frame).ratio).toBe(Infinity)
  })
  it('rejects mismatched crops', () => {
    expect(() => compareCentre(picture(), { ...picture(), width: 63 })).toThrow('matching')
  })
})
