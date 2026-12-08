import { expect } from 'playwright/test'

export async function checkWizardFailure({ browser, origin }) {
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1000, height: 800 } })
  const frame = '**/lab/planet-viewer-frame.html?**'
  try {
    await page.route(frame, route =>
      route.fulfill({
        contentType: 'text/html',
        body: `<script>parent.postMessage({ source: 'planet-viewer-frame', error: 'Injected reveal failure' }, location.origin)</script>`,
      }),
    )
    await page.goto(`${origin}/lab/planet-viewer.html?kind=giant&seed=18&wizard=reveal&mute=1`)
    const wizard = page.locator('#wizard')
    await expect(wizard.getByRole('alert')).toContainText('Injected reveal failure')
    await page.unroute(frame)
    await wizard.getByRole('button', { name: 'Retry' }).click()
    await expect(wizard).toBeHidden({ timeout: 30000 })
    await expect(page.locator('iframe[data-visible=true]')).toBeVisible()
  } finally {
    await page.close()
  }
}
