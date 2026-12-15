import { expect } from 'playwright/test'

export async function checkPlanetPreparation({ browser, origin, artifacts }) {
  const page = await browser.newPage()
  await page.route(`${origin}/preparation-check`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  const failures = []
  for (const check of [
    'contextLossSolid',
    'stormSeam',
    'contextLossGas',
    'contextLossDuringSceneCompile',
    'upload',
    'workerFailure',
    'disposeWhileCompiling',
    'disposeWithContextLost',
    'hostState',
    'gasEdits',
    'airEdits',
  ]) {
    await page.goto(`${origin}/preparation-check`)
    const result = await page.evaluate(async check => (await import('/tests/planetPreparationFixture.mjs'))[check](), check)
    artifacts.summary({ check, ...result })
    if (!result.passed) failures.push({ check, ...result })
  }
  await page.close()
  expect(failures).toEqual([])
}
