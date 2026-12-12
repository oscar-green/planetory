import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startSite, buildSite, staticServer } from '../scripts/site.mjs'
import { checkDocs, crawlDocs, firstPaints, navigationTimings } from './siteReview.mjs'
export { staticServer } from '../scripts/site.mjs'
import { chromium, expect } from 'playwright/test'
import { watchPage, assertNoErrors, imageDifference } from './review.mjs'
import { fileURLToPath } from 'node:url'

export const directory = resolve('.artifacts/docs')
export async function assertPlanet(page, path) {
  const canvas = page.locator('body > canvas').last()
  await expect(canvas).toBeVisible()
  const png = await canvas.screenshot({ path })
  const stats = await page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const canvas = new OffscreenCanvas(64, 64),
      ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, bitmap.width * 0.4, bitmap.height * 0.4, bitmap.width * 0.2, bitmap.height * 0.2, 0, 0, 64, 64)
    const data = ctx.getImageData(0, 0, 64, 64).data
    const values = []
    for (let i = 0; i < data.length; i += 4) values.push(data[i] + data[i + 1] + data[i + 2])
    return { lit: values.filter(v => v > 45).length / values.length, range: Math.max(...values) - Math.min(...values) }
  }, png.toString('base64'))
  assert.ok(stats.lit > 0.08 && stats.range > 35, `Blank or flat planet: ${JSON.stringify(stats)}`)
  return png
}
async function ready(page) {
  await expect(page.locator('#status')).toHaveText('Ready', { timeout: 180000 })
}
async function runExamples(browser, origin, suffix, interactions = true) {
  const results = []
  for (const name of ['smallest', 'scene', 'system', 'customize', 'editing', 'quality', 'saving', 'blueprint', 'workers']) {
    const context = await browser.newContext({
      viewport: { width: 1000, height: 760 },
      deviceScaleFactor: 1,
      isMobile: name === 'system',
      hasTouch: name === 'system',
    })
    const page = await context.newPage(),
      errors = [],
      workers = []
    watchPage(page, { errors })
    page.on('worker', worker => workers.push(worker.url()))
    await page.goto(`${origin}/examples/${name}/index.html`)
    await ready(page)
    for (const href of await page.locator('a[href]').evaluateAll(links => links.map(link => link.href))) {
      const response = await page.request.get(href)
      assert.ok(response.ok(), `Broken example link: ${href}`)
    }
    await expect(page.getByRole('link', { name: 'Guide', exact: true })).toHaveAttribute('href', /\/docs\//)
    if (name === 'blueprint') await expect(page.locator('#map')).toHaveAttribute('data-ready', 'true', { timeout: 180000 })
    const first = await assertPlanet(page, resolve(directory, `${name}-${suffix}.png`))
    if (interactions && name === 'system') {
      const pause = page.getByRole('button', { name: 'Pause' })
      if (await pause.isVisible()) await pause.click()
      const maris = page.getByRole('button', { name: 'Maris' })
      const left = async () => (await maris.boundingBox()).x
      const start = await left()
      await page.mouse.move(500, 380)
      await page.mouse.down()
      await page.mouse.move(580, 380, { steps: 4 })
      await page.mouse.up()
      await expect.poll(left).toBeCloseTo(start + 80, 0)
      await page.mouse.wheel(0, -400)
      await expect.poll(left).toBeLessThan(start + 65)
      await page.mouse.wheel(0, 400)
      await expect.poll(left).toBeCloseTo(start + 80, 0)
      await maris.click()
      await expect(page.getByRole('heading')).toHaveText('Following Maris')
      const close = await assertPlanet(page, resolve(directory, `system-close-${suffix}.png`))
      assert.ok((await imageDifference(page, first, close)) > 2)
      await page.getByRole('button', { name: 'Reset view' }).click()
      await expect(maris).toBeVisible()
      await expect.poll(left).toBeCloseTo(start, 0)
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.locator('body > canvas')).toHaveCSS('width', '390px')
      await expect(maris).toBeInViewport()
      const mobileStart = await left()
      const cdp = await context.newCDPSession(page)
      const touch = (type, points) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
      // The same swipe rotates Maris to the left with one finger and pans right with two.
      for (const fingers of [1, 2]) {
        const points = x =>
          [
            [x, 520],
            [x, 620],
          ].slice(0, fingers)
        await touch('touchStart', points(160))
        for (let x = 170; x <= 220; x += 10) await touch('touchMove', points(x))
        await touch('touchEnd', [])
        if (fingers === 1) await expect.poll(left).toBeLessThan(mobileStart - 5)
        else await expect.poll(left).toBeCloseTo(mobileStart + 60, 0)
        await page.click('#reset')
        await expect.poll(left).toBeCloseTo(mobileStart, 0)
      }
      await touch('touchStart', [
        [170, 422],
        [220, 422],
      ])
      await touch('touchMove', [
        [145, 422],
        [245, 422],
      ])
      await touch('touchEnd', [])
      await expect.poll(left).toBeLessThan(mobileStart - 30)
      await cdp.detach()
    }
    if (interactions && name === 'customize') {
      await page.click('#giant')
      await ready(page)
      const second = await assertPlanet(page, resolve(directory, `giant-${suffix}.png`))
      assert.ok((await imageDifference(page, first, second)) > 2)
    }
    if (interactions && name === 'editing') {
      const starts = workers.length
      await page.click('#live')
      await page.waitForTimeout(500)
      const changed = await assertPlanet(page, resolve(directory, `editing-live-${suffix}.png`))
      assert.ok((await imageDifference(page, first, changed)) > 2)
      assert.equal(workers.length, starts, 'Live change must not create workers')
      await page.click('#rebuild')
      await expect(page.locator('#status')).toContainText('previous planet', { timeout: 5000 })
      await assertPlanet(page, resolve(directory, `editing-pending-${suffix}.png`))
      await ready(page)
      await expect(page.locator('body')).toHaveAttribute('data-seed', '8')
      const rebuilt = await assertPlanet(page, resolve(directory, `editing-rebuilt-${suffix}.png`))
      assert.ok((await imageDifference(page, changed, rebuilt)) > 2)
    }
    if (interactions && name === 'saving') {
      const saved = await page.inputValue('#json')
      await page.fill('#json', '{"seed":-1}')
      await page.click('#load')
      await expect(page.locator('#error')).toContainText('kind must be one of')
      await assertPlanet(page)
      await page.fill('#json', saved)
      await page.click('#load')
      await ready(page)
      await expect(page.locator('#error')).toHaveText('')
      await page.click('#address')
      assert.ok(page.url().includes('kind=islands'))
      await page.reload()
      await ready(page)
      await assertPlanet(page)
    }
    if (name === 'workers')
      assert.ok(
        workers.some(url => /surface/.test(url)),
        `No factory worker: ${workers}`,
      )
    if (interactions && name === 'quality') {
      for (const quality of ['low', 'medium', 'high']) {
        await page.selectOption('#quality', quality)
        await ready(page)
        await page.waitForFunction(() => JSON.parse(document.querySelector('#measurements').textContent || '{}').frames >= 120)
        const measurement = JSON.parse(await page.textContent('#measurements'))
        results.push(measurement)
        await assertPlanet(page, resolve(directory, `quality-${quality}-${suffix}.png`))
      }
    }
    assertNoErrors(errors)
    console.log(`${suffix}: ${name} passed`)
    await context.close()
  }
  return results
}
export async function run() {
  await mkdir(directory, { recursive: true })
  const server = await startSite({ port: 0, docsPort: 0 })
  let browser, production, independent
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    })
    const origin = server.origin
    const measurements = await runExamples(browser, origin, 'dev')
    await writeFile(resolve(directory, 'quality.json'), JSON.stringify({ browser: browser.version(), measurements }, null, 2))
    console.log('Checking development docs')
    await checkDocs(browser, origin, 'dev')
    await firstPaints(browser, origin, 'dev')
    await buildSite()
    production = await staticServer('site')
    const prodOrigin = production.origin
    await runExamples(browser, prodOrigin, 'static', false)
    await checkDocs(browser, prodOrigin, 'static')
    await crawlDocs(browser, prodOrigin)
    await firstPaints(browser, prodOrigin)
    await navigationTimings(browser, prodOrigin)
    await import('../examples/workers/build.mjs')
    independent = await staticServer('.artifacts/esbuild')
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } }),
      errors = [],
      workers = []
    watchPage(page, { errors })
    page.on('worker', worker => workers.push(worker.url()))
    await page.goto(`${independent.origin}/`)
    await ready(page)
    await assertPlanet(page, resolve(directory, 'workers-esbuild.png'))
    assert.ok(
      workers.some(url => url.endsWith('/surface.js')),
      `No esbuild worker: ${workers}`,
    )
    assertNoErrors(errors)
    console.log('esbuild: explicit worker bundle passed')
    await writeFile(resolve(directory, 'result.json'), JSON.stringify({ passed: true, measurements, esbuildWorkers: workers }, null, 2))
  } finally {
    await browser?.close()
    await server.close()
    await production?.close()
    await independent?.close()
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await run()
