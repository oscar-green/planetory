import { expect } from 'playwright/test'

export async function checkLabLayout({ browser, origin, artifacts }) {
  const portrait = { width: 390, height: 844 }
  const page = await browser.newPage({ viewport: portrait, isMobile: true, hasTouch: true })
  const url = `${origin}/lab/planet-viewer.html?kind=continents&seed=7&quality=low&play=0`
  try {
    await page.goto(url)
    const stage = page.locator('#stage')
    const panel = page.locator('aside')
    await page.locator('#tab-sea').tap()
    expect((await panel.boundingBox()).y).toBeGreaterThan((await stage.boundingBox()).y)

    for (const width of [844, 667, 568]) {
      await page.setViewportSize({ width, height: width === 568 ? 320 : 390 })
      await expect(page.locator('#metrics')).toBeHidden()
      const preview = await stage.boundingBox()
      const controls = await panel.boundingBox()
      expect(preview.x + preview.width).toBe(controls.x)
      expect(preview.height).toBe(controls.height)
      await expect(page.locator('#tab-sea')).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('#rail')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#play')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#reset-orientation')).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      if (width === 844) {
        await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 60000 })
        await expect(page.locator('#planet-loader')).toBeHidden()
        await page.screenshot({ path: artifacts.file('landscape.png') })
      }
    }

    await page.setViewportSize(portrait)
    expect((await panel.boundingBox()).y).toBeGreaterThan((await stage.boundingBox()).y)
    await expect(page.locator('#field-seaLevel')).toBeVisible()
  } finally {
    await page.close()
  }

  const desktop = await browser.newPage({ viewport: { width: 844, height: 390 } })
  try {
    // Keep the first render pending while the transport wraps below the loader.
    await desktop.route('**/lab/planet-viewer-frame.html?**', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }))
    await desktop.goto(url)
    const label = desktop.locator('#planet-loader span')
    await expect(label).toBeVisible()
    const box = await label.boundingBox()
    expect(box.y + box.height).toBeLessThan((await desktop.locator('#transport').boundingBox()).y)
    await desktop.emulateMedia({ reducedMotion: 'reduce' })
    await expect(desktop.locator('#satellite')).toHaveCSS('animation-name', 'none')
    await expect(desktop.locator('#find')).toBeVisible()
    await expect(desktop.locator('#metrics')).toBeVisible()
    expect((await desktop.locator('aside').boundingBox()).x).toBe(0)
  } finally {
    await desktop.close()
  }
}
