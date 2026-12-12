import { expect } from 'playwright/test'
import { assertNoErrors, at, watchPage } from './review.mjs'

export async function checkStars({ browser, origin, artifacts }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = watchPage(page)
  const ready = async () => {
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30000 })
    await expect(page.locator('body')).toHaveAttribute('data-preparing', 'false', { timeout: 30000 })
    assertNoErrors(errors)
  }
  // The frame preserves its drawing buffer. Sample the disc away from the sky.
  const tint = () =>
    page
      .frameLocator('iframe[data-visible="true"]')
      .locator('canvas')
      .evaluate(canvas => {
        const ctx = new OffscreenCanvas(16, 16).getContext('2d')
        const { width: w, height: h } = canvas
        ctx.drawImage(canvas, w / 2 - h * 0.2, h * 0.3, h * 0.4, h * 0.4, 0, 0, 16, 16)
        const { data } = ctx.getImageData(0, 0, 16, 16)
        const mean = c => data.reduce((sum, value, i) => sum + (i % 4 === c ? value : 0), 0) / 256
        const [r, g, b] = [mean(0), mean(1), mean(2)]
        if (Math.max(r, g, b) < 120) return 'dark'
        if (b > r + 20) return 'blue'
        if (r > b + 25) return g > 165 ? 'solar' : 'red'
        return 'white'
      })
  try {
    await page.goto(at('/lab/planet-viewer.html?kind=star&seed=7&play=0', origin))
    await ready()
    const stage = page.locator('#frames')
    for (const style of ['solar', 'red', 'white', 'blue']) {
      if (style !== 'solar') await page.locator('#star-style-' + style).click()
      await ready()
      await expect.poll(tint).toBe(style)
      await stage.screenshot({ path: artifacts.file(style + '.png') })
    }
    await page.locator('#tab-star').click()
    const build = await page.locator('body').getAttribute('data-build')
    const glow = page.locator('#field-corona')
    const rays = page.locator('#field-rays')
    await expect(rays).toHaveValue('0.2')
    await rays.press('Home')
    await expect.poll(() => new URL(page.url()).searchParams.get('rays')).toBe('0')
    await expect(glow).toHaveValue('1.25')
    await glow.press('Home')
    await rays.press('End')
    await expect.poll(() => new URL(page.url()).searchParams.get('rays')).toBe('1')
    await expect(glow).toHaveValue('0')
    await page.locator('#colour-star').evaluate(input => {
      input.value = '#ff3300'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect.poll(() => new URL(page.url()).searchParams.get('c.star')).toBe('ff3300')
    await expect.poll(tint).toBe('red')
    await expect(page.locator('body')).toHaveAttribute('data-build', build)
    await page.screenshot({ path: artifacts.file('custom.png') })
    await page.goto(at('/lab/planet-viewer.html?wizard=seed&kind=star&seed=7', origin))
    await page.locator('#wizard').getByRole('radio', { name: 'Blue', exact: true }).click()
    await page.locator('.wz-card:not(.wz-probe) .wz-next').click()
    await page.locator('#wizard').getByRole('radio', { name: 'Bright', exact: true }).click()
    await page.screenshot({ path: artifacts.file('wizard.png') })
    await page.locator('.wz-card:not(.wz-probe) .wz-next').click()
    await page.locator('#wizard').getByRole('button', { name: 'Reveal the star' }).click()
    await ready()
    await expect(page.locator('#wizard')).toBeHidden({ timeout: 15000 })
    assertNoErrors(errors)
  } finally {
    await page.close()
  }
}
