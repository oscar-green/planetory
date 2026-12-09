import { expect } from 'playwright/test'
import { writeFileSync } from 'node:fs'
import { at, watchPage, assertNoErrors } from './review.mjs'
/**
 * The viewer's next real draw against a whole redraw of that same frame, so a
 * picture edge at the centre does not count as a seam. Saves both pictures.
 */
export async function captureSeam(page, artifacts, name) {
  const frame = page.frames().find(frame => frame.url().includes('/lab/planet-viewer-frame.html'))
  const { actual, reference, ...sample } = await frame.evaluate(async () => {
    const { captureZoomFrame } = await import('/tests/planetZoomCapture.ts')
    return captureZoomFrame()
  })
  for (const [suffix, png] of [
    ['', actual],
    ['-whole', reference],
  ])
    writeFileSync(artifacts.file(`${name}${suffix}.png`), Buffer.from(png.split(',')[1], 'base64'))
  return sample
}
export async function checkViewerZoom({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
  const page = await context.newPage(),
    errors = [],
    seams = []
  watchPage(page, { errors })
  const ready = () => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
  const capture = name => captureSeam(page, artifacts, name)
  try {
    for (const speed of [3, 14, 35])
      for (const direction of [-1, 1]) {
        await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&zoom=3', origin))
        await ready()
        await page.evaluate(
          ({ speed, direction }) => {
            const run = () => {
              document.querySelector('#gesture').dispatchEvent(new WheelEvent('wheel', { deltaY: speed * direction, cancelable: true }))
              window.zoomCheckFrame = requestAnimationFrame(run)
            }
            run()
          },
          { speed, direction },
        )
        const moving = []
        try {
          for (let i = 0; i < 5; i++) {
            const sample = { speed, direction, ...(await capture(`zoom-${speed}-${direction}-${i}`)) }
            seams.push(sample)
            expect(sample.ratio, JSON.stringify(sample)).toBeLessThan(2.5)
            if (sample.scale === 0.375) {
              moving.push(sample)
              expect(sample.half, JSON.stringify(sample)).toBe(false)
            }
          }
          expect(moving.length, `No moving-density frame at speed ${speed}, direction ${direction}`).toBeGreaterThan(0)
        } finally {
          await page.evaluate(() => cancelAnimationFrame(window.zoomCheckFrame))
        }
      }

    // Always include the zoom bounds; screenshot timing used to miss the small
    // planet whose real central cloud edge exceeded the image-average limit.
    for (const zoom of [0.2, 8]) {
      await page.goto(at(`/lab/planet-viewer.html?kind=continents&seed=1&time=10000&zoom=${zoom}`, origin))
      await ready()
      const sample = { endpoint: zoom, ...(await capture(`zoom-bound-${zoom}`)) }
      seams.push(sample)
      expect(sample.ratio, JSON.stringify(sample)).toBeLessThan(2.5)
    }
    assertNoErrors(errors)
  } finally {
    artifacts.summary?.({ seams, maxRatio: Math.max(...seams.map(sample => sample.ratio)), limit: 2.5 })
    await context.close()
  }
}
