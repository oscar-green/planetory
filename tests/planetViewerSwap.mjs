import { expect } from 'playwright/test'
import { assertNoErrors, muted, watchPage, imageDifference } from './review.mjs'

export async function checkViewerSwap({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 })
  const page = await context.newPage(),
    errors = []
  watchPage(page, { errors })
  const settled = async () => {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
    await expect(page.locator('body')).toHaveAttribute('data-preparing', 'false', { timeout: 120000 })
    await expect(page.locator('iframe')).toHaveCount(1)
  }
  try {
    await page.goto(muted('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&play=0&view=wide', origin))
    await settled()
    // Another kind leaves the visible planet untouched until the new one is ready: no moons, rings, colours or light first.
    let open
    const held = new Promise(resolve => {
      open = resolve
    })
    await page.route('**/lab/planet-viewer-frame.html?**', async route => {
      await held
      await route.continue().catch(() => {})
    })
    await page.locator('details[data-section="world"] summary').click()
    // After the first planet's fade-in, without the badge and caption over the stage.
    await page.waitForTimeout(600)
    const picture = () => page.locator('#frames').screenshot({ style: '#preparing, .caption { visibility: hidden !important }' })
    const still = await picture()
    await page.getByRole('radio', { name: 'Banded giant', exact: true }).click()
    await expect(page.locator('#preparing')).toBeVisible()
    await page.waitForTimeout(600)
    expect(await imageDifference(page, still, await picture())).toBeLessThan(0.002)
    open()
    await settled()
    await page.unroute('**/lab/planet-viewer-frame.html?**')
    expect(await imageDifference(page, still, await picture())).toBeGreaterThan(0.5)
    await page.goto(muted('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&play=0&zoom=2.4', origin))
    await settled()
    await page.locator('details[data-section="features"] summary').click()
    // Sample actual visible canvas pixels every paint, not just iframe presence.
    await page.evaluate(() => {
      window.swapSamples = []
      const sample = () => {
        let lit = 0
        const frames = [...document.querySelectorAll('#frames iframe')]
        for (const frame of frames) {
          if (getComputedStyle(frame).opacity === '0') continue
          const canvas = frame.contentDocument?.querySelector('canvas')
          if (!canvas) continue
          const small = new OffscreenCanvas(24, 24),
            ctx = small.getContext('2d')
          ctx.drawImage(canvas, canvas.width / 4, canvas.height / 4, canvas.width / 2, canvas.height / 2, 0, 0, 24, 24)
          const pixels = ctx.getImageData(0, 0, 24, 24).data
          for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 60) lit++
        }
        window.swapSamples.push({ lit, frames: frames.length })
        window.swapSampleFrame = requestAnimationFrame(sample)
      }
      sample()
    })
    // Hold replacement navigation so rotation, zoom and clock are exercised while preparing.
    let release
    const gate = new Promise(resolve => {
      release = resolve
    })
    await page.route('**/lab/planet-viewer-frame.html?**', async route => {
      await gate
      await route.continue().catch(() => {})
    })
    const old = await page.locator('iframe').elementHandle()
    await page.locator('#feature-erosion').uncheck()
    await expect(page.locator('iframe')).toHaveCount(2)
    await expect(page.locator('#preparing')).toBeVisible()
    const before = await page.locator('#frames').screenshot()
    const box = await page.locator('#gesture').boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 10, { steps: 4 })
    await page.mouse.up()
    await page.mouse.wheel(0, -20)
    await page.locator('#time').evaluate(input => {
      input.value = '10010'
      input.dispatchEvent(new Event('input'))
    })
    await page.waitForTimeout(300)
    expect(
      await imageDifference(page, before.toString('base64'), (await page.locator('#frames').screenshot()).toString('base64')),
    ).toBeGreaterThan(0.5)
    expect(await old.evaluate(el => el.isConnected)).toBe(true)
    // A newer change cancels the hidden frame without discarding the visible one.
    const stale = await page.locator('iframe').nth(1).elementHandle()
    await page.locator('#feature-erosion').check()
    await page.waitForTimeout(250)
    expect(await stale.evaluate(el => el.isConnected)).toBe(false)
    await expect(page.locator('iframe')).toHaveCount(1)
    await page.locator('#feature-erosion').uncheck()
    await expect(page.locator('iframe')).toHaveCount(2)
    // Animation speed 1×: the slider is logarithmic.
    await page.locator('#speed').evaluate(input => {
      input.value = '0'
      input.dispatchEvent(new Event('input'))
    })
    await expect(page.locator('#speed').locator('xpath=ancestor::div[contains(@class,"control")]').locator('output')).toHaveText('1×')
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect.poll(async () => Number(await page.locator('#time').inputValue())).toBeGreaterThan(10010)
    release()
    await settled()
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await page.unroute('**/lab/planet-viewer-frame.html?**')
    expect(await old.evaluate(el => el.isConnected)).toBe(false)
    const samples = await page.evaluate(() => {
      cancelAnimationFrame(window.swapSampleFrame)
      return window.swapSamples
    })
    artifacts.summary({
      swapSamples: samples.length,
      minimumLitPixels: Math.min(...samples.map(s => s.lit)),
      maximumRenderers: Math.max(...samples.map(s => s.frames)),
    })
    expect(Math.min(...samples.map(s => s.lit))).toBeGreaterThan(100)
    expect(Math.max(...samples.map(s => s.frames))).toBeLessThanOrEqual(2)
    await page.screenshot({ path: artifacts.file('swap-ready.png') })
    // Failed preparation preserves the last good picture. Hidden metrics cannot win.
    const retained = await page.locator('iframe').elementHandle()
    await page.route('**/lab/planet-viewer-frame.html?**', route =>
      route.fulfill({
        contentType: 'text/html',
        body: `<script>
      parent.postMessage({source:'planet-viewer-frame',metrics:{gpu:999,fps:999,prepMs:999,memory:999}},location.origin);
      parent.postMessage({source:'planet-viewer-frame',error:'Injected preparation failure'},location.origin);
    </script>`,
      }),
    )
    await page.locator('#feature-erosion').check()
    await expect(page.locator('#status')).toContainText('Injected preparation failure')
    await settled()
    expect(await retained.evaluate(el => el.isConnected)).toBe(true)
    await expect(page.locator('#metrics')).not.toContainText('999')
    await page.unroute('**/lab/planet-viewer-frame.html?**')
    // Retry plus hold/release comparison all take the same prepared swap path.
    await page.locator('#feature-erosion').uncheck()
    await page.locator('#feature-erosion').check()
    await settled()
    await page.keyboard.down('c')
    await settled()
    await page.keyboard.up('c')
    await settled()
    assertNoErrors(errors)
  } finally {
    await context.close()
  }
}
export const manifest = { description: 'Live planet replacement, cancellation and failure without black frames', needs: 'client' }
export const run = checkViewerSwap
