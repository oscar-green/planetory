import { expect } from 'playwright/test'
import { centreSeam } from './planetViewerMotion.mjs'
import { muted, watchPage, assertNoErrors } from './review.mjs'
export async function checkViewerZoom({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
  const page = await context.newPage(),
    errors = [],
    seams = []
  watchPage(page, { errors })
  const ready = () => expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
  try {
    for (const speed of [3, 14, 35])
      for (const direction of [-1, 1]) {
        await page.goto(muted('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&zoom=3', origin))
        await ready()
        const box = await page.locator('#gesture').boundingBox()
        const clip = { x: box.x + box.width / 2 - 240, y: box.y + box.height / 2 - 200, width: 480, height: 400 }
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
        try {
          for (let i = 0; i < 5; i++) {
            const png = await page.screenshot({ clip, path: artifacts.file(`zoom-${speed}-${direction}-${i}.png`) })
            const sample = { speed, direction, ...(await centreSeam(page, png)) }
            seams.push(sample)
            expect(sample.ratio, JSON.stringify(sample)).toBeLessThan(2.5)
          }
        } finally {
          await page.evaluate(() => cancelAnimationFrame(window.zoomCheckFrame))
        }
      }

    assertNoErrors(errors)
  } finally {
    artifacts.summary?.({ seams, maxRatio: Math.max(...seams.map(sample => sample.ratio)), limit: 2.5 })
    await context.close()
  }
}
