import { expect } from 'playwright/test'
import { assertNoErrors, watchPage } from './review.mjs'

export async function checkSolar({ browser, origin, artifacts }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  watchPage(page, { errors })
  try {
    await page.goto(`${origin}/lab/planet-viewer.html?kind=continents&seed=1&time=210&play=0&quality=low`)
    const body = page.locator('body')
    await expect(body).toHaveAttribute('data-ready', 'true', { timeout: 60000 })
    const builds = await body.getAttribute('data-build')
    const sun = page.locator('#sun')
    await sun.click()
    await expect(page.locator('#year')).toBeDisabled()
    await page.getByRole('button', { name: 'Sunrise' }).click()
    await expect(page.locator('#sun-menu')).toBeHidden()
    await sun.click()
    await expect(page.locator('#follow')).toBeChecked()
    await page.locator('#orbit').check()
    await page.locator('#day').fill('30')
    await page.locator('#year').fill('8')
    await page.keyboard.press('Tab')
    await expect.poll(() => new URL(page.url()).searchParams.get('year')).toBe('8')
    await page.screenshot({ path: artifacts.file('sun.png') })
    const frame = page.frames().find(f => f.parentFrame())
    const ground = () =>
      frame.evaluate(async () => {
        const { inspectFrame } = await import('/lab/viewer/frame.ts')
        const { camera, system } = inspectFrame()
        return camera.quaternion.clone().invert().multiply(system.planet.quaternion).toArray()
      })
    const morning = await ground()
    await page.getByRole('button', { name: 'Sunset' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('day')).toBe('30')
    await page.locator('#play').click()
    await expect.poll(() => new URL(page.url()).searchParams.has('time')).toBe(false)
    await page.locator('#play').click()
    const evening = await ground()
    expect(Math.abs(morning.reduce((dot, v, i) => dot + v * evening[i], 0))).toBeCloseTo(1, 6)
    expect(await body.getAttribute('data-build')).toBe(builds)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      await sun.click()
      await expect(page.locator('#sun-menu')).toBeInViewport({ ratio: 1 })
      await expect(page.locator('#reset-orientation')).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: artifacts.file(`sun-${width}.png`) })
      await page.keyboard.press('Escape')
    }
    assertNoErrors(errors)
  } finally {
    await page.close()
  }
}
