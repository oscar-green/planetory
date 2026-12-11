import { expect } from 'playwright/test'
import { assertNoErrors, at, watchPage, imageDifference } from './review.mjs'

/** Seconds on the viewer's h:mm:ss clock. */
export const clockSeconds = text => text.split(':').reduce((total, part) => total * 60 + Number(part), 0)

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
  // Untouched: a swap leak differs by far more, while temporal super-resolution
  // leaves a still picture with a sub-level jitter ripple (0.01 to 0.03).
  const UNTOUCHED = 0.1
  try {
    await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&play=0&view=wide', origin))
    await settled()
    // Another kind leaves the visible planet untouched until the new one is ready: no moons, rings, colours or light first.
    // Only the world changes, so the visible frame builds it in place; hold each finished build there before it swaps.
    const shown = await page.locator('iframe').elementHandle()
    const inside = await shown.contentFrame()
    const hold = fail =>
      inside.evaluate(fail => {
        window.held = []
        window.holdSwap = { then: (resolve, reject) => window.held.push(fail ? () => reject(new Error(fail)) : resolve) }
      }, fail)
    const heldCount = count => inside.waitForFunction(count => window.held.length === count, count, { timeout: 120000 })
    await hold()
    await page.locator('#tab-world').click()
    // After the first planet's fade-in, without the badge and caption over the stage.
    await page.waitForTimeout(600)
    const picture = () =>
      page.locator('#frames').screenshot({ style: '#preparing, .caption, .transport { visibility: hidden !important }' })
    const still = await picture()
    const builds = Number(await page.locator('body').getAttribute('data-build'))
    await page.getByRole('radio', { name: 'Banded giant', exact: true }).click()
    await expect(page.locator('#preparing')).toBeVisible()
    await heldCount(1)
    expect(await imageDifference(page, still, await picture())).toBeLessThan(UNTOUCHED)
    // A newer world supersedes the held one, which must never swap in, even when it is let go last.
    await page.getByRole('radio', { name: 'Ice giant', exact: true }).click()
    await heldCount(2)
    expect(await imageDifference(page, still, await picture())).toBeLessThan(UNTOUCHED)
    await inside.evaluate(() => window.held[1]())
    await settled()
    const iceGiant = await picture()
    expect(await imageDifference(page, still, iceGiant)).toBeGreaterThan(0.5)
    await inside.evaluate(() => window.held[0]())
    await page.waitForTimeout(600)
    expect(await imageDifference(page, iceGiant, await picture())).toBeLessThan(UNTOUCHED)
    expect(Number(await page.locator('body').getAttribute('data-build'))).toBe(builds + 2)
    expect(await shown.evaluate(el => el.isConnected)).toBe(true)
    // A build that fails in place keeps the planet on screen and reports why.
    await hold('Injected in-place failure')
    await page.getByRole('radio', { name: 'Continents', exact: true }).click()
    await heldCount(1)
    await inside.evaluate(() => window.held[0]())
    await expect(page.locator('#status')).toContainText('Injected in-place failure')
    await settled()
    expect(await imageDifference(page, iceGiant, await picture())).toBeLessThan(UNTOUCHED)
    expect(await shown.evaluate(el => el.isConnected)).toBe(true)
    // A render failure after ready still reports the error and keeps the previous system.
    await hold()
    await page.getByRole('radio', { name: 'Hot desert', exact: true }).click()
    await heldCount(1)
    await inside.evaluate(async () => {
      const { inspectFrame } = await import('/lab/viewer/frame.ts')
      const { renderer } = inspectFrame()
      const render = renderer.render
      renderer.render = function (scene, camera) {
        if (scene.getObjectByName('solid-planet')) {
          renderer.render = render
          throw new Error('Injected first draw failure')
        }
        return render.call(this, scene, camera)
      }
      window.held[0]()
    })
    await expect(page.locator('#status')).toContainText('Injected first draw failure')
    await settled()
    expect(await imageDifference(page, iceGiant, await picture())).toBeLessThan(UNTOUCHED)

    // Cancel and release the candidate in the same JavaScript task. A queued
    // controls message alone cannot cancel the ready continuation in time.
    await hold()
    await page.getByRole('radio', { name: 'Banded giant', exact: true }).click()
    await heldCount(1)
    const staleReady = await page.evaluate(async () => {
      const frame = document.querySelector('#frames iframe')
      const module = await frame.contentWindow.eval("import('/lab/viewer/frame.ts')")
      const prior = module.inspectFrame().system
      const continents = Array.from(document.querySelectorAll('[role=radio]')).find(button => button.textContent.trim() === 'Continents')
      continents.click()
      frame.contentWindow.held[0]()
      await new Promise(resolve => setTimeout(resolve, 0))
      return module.inspectFrame().system !== prior
    })
    expect(staleReady).toBe(false)
    await heldCount(2)
    await inside.evaluate(() => window.held[1]())
    await settled()
    // A renderer setting can supersede an in-frame build without letting it draw.
    await hold()
    await page.getByRole('radio', { name: 'Banded giant', exact: true }).click()
    await heldCount(1)
    const switchedEarly = await page.evaluate(async () => {
      const frame = document.querySelector('#frames iframe')
      const module = await frame.contentWindow.eval("import('/lab/viewer/frame.ts')")
      const old = module.inspectFrame().system
      const quality = document.querySelector('[aria-label="Quality"]')
      const medium = Array.from(quality.querySelectorAll('button')).find(button => button.textContent.trim() === 'Medium')
      medium.click()
      frame.contentWindow.held[0]()
      await new Promise(resolve => setTimeout(resolve, 0))
      return module.inspectFrame().system !== old
    })
    expect(switchedEarly).toBe(false)
    await settled()
    expect(await shown.evaluate(el => el.isConnected)).toBe(false)
    expect(await page.locator('#frames iframe').getAttribute('src')).toContain('quality=medium')
    await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=1&time=10000&play=0&zoom=2.4', origin))
    await settled()
    await page.locator('#tab-land').click()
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
    await expect.poll(async () => clockSeconds(await page.locator('#time').textContent())).toBeGreaterThan(10000)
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
