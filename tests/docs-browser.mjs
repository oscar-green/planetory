import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { createServer as httpServer } from 'node:http'
import { createServer, build, preview } from 'vite'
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
export async function staticServer(root) {
  root = resolve(root)
  const server = httpServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname))
      if (!path.startsWith(root + sep)) {
        res.writeHead(403).end()
        return
      }
      const data = await readFile(path)
      res.setHeader(
        'content-type',
        { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' }[extname(path)] ?? 'application/octet-stream',
      )
      res.end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}
async function runExamples(browser, origin, suffix, interactions = true) {
  const results = []
  for (const name of ['smallest', 'scene', 'customize', 'editing', 'quality', 'saving', 'blueprint', 'workers']) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 760 }, deviceScaleFactor: 1 })
    const page = await context.newPage(),
      errors = [],
      workers = []
    watchPage(page, { errors })
    page.on('worker', worker => workers.push(worker.url()))
    await page.goto(`${origin}/examples/${name}/index.html?mute=1`)
    await ready(page)
    if (name === 'blueprint') await expect(page.locator('#map')).toHaveAttribute('data-ready', 'true', { timeout: 180000 })
    const first = await assertPlanet(page, resolve(directory, `${name}-${suffix}.png`))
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
      await expect(page.locator('#error')).toContainText('format')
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
async function runDocs(browser, origin, suffix) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage(),
    errors = []
  watchPage(page, { errors })
  for (const name of ['index', 'getting-started', 'api-planetory', 'api-generator', 'api-parts']) {
    await page.goto(`${origin}/lab/docs/index.html?mute=1&page=${name}`)
    await expect(page.locator('main h1')).toBeVisible()
    await page.screenshot({ path: resolve(directory, `docs-${name}-${suffix}.png`) })
    if (name === 'getting-started') {
      const code = await page.locator('pre code').first().textContent()
      await page.bringToFront()
      await page.getByRole('button', { name: 'Copy code' }).first().click()
      await expect(page.getByRole('button', { name: 'Copy code' }).first()).toHaveText('Copied', { timeout: 5000 })
      assert.equal(
        await page.evaluate(() =>
          Promise.race([
            navigator.clipboard.readText(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Clipboard read timed out')), 5000)),
          ]),
        ),
        code,
      )
      await page.getByRole('link', { name: 'Try the example' }).click()
      await ready(page)
      await assertPlanet(page)
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${origin}/lab/docs/index.html?mute=1&page=getting-started`)
  await expect(page.locator('main h1')).toBeVisible()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: resolve(directory, `docs-phone-${suffix}.png`) })
  await page.getByRole('button', { name: 'Pages' }).click()
  await page.getByRole('link', { name: 'Save and load', exact: true }).click()
  await expect(page.locator('main h1')).toHaveText('Save and load worlds')
  // Both entry states expose docs, including in the static build.
  for (const query of ['mute=1', 'mute=1&kind=giant&seed=2']) {
    await page.goto(`${origin}/lab/planet-viewer.html?${query}`)
    const docsLink = page
      .locator(query.includes('kind=') ? 'body > header' : '.wz-actions')
      .getByRole('link', { name: 'Docs', exact: true })
    await expect(docsLink).toBeVisible({ timeout: 30000 })
    if (query.includes('kind=')) await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 180000 })
    await docsLink.click()
    await expect(page.locator('main h1')).toHaveText('Put a planet in your project')
  }
  assertNoErrors(errors)
  await context.close()
}
export async function run() {
  await mkdir(directory, { recursive: true })
  const server = await createServer({ server: { port: 0, open: false } })
  await server.listen()
  let browser, production, independent
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    })
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const measurements = await runExamples(browser, origin, 'dev')
    await writeFile(resolve(directory, 'quality.json'), JSON.stringify({ browser: browser.version(), measurements }, null, 2))
    console.log('Checking development docs')
    await runDocs(browser, origin, 'dev')
    await build()
    production = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
    const prodOrigin = `http://127.0.0.1:${production.httpServer.address().port}`
    await runExamples(browser, prodOrigin, 'static', false)
    await runDocs(browser, prodOrigin, 'static')
    await import('../examples/workers/build.mjs')
    independent = await staticServer('.artifacts/esbuild')
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } }),
      errors = [],
      workers = []
    watchPage(page, { errors })
    page.on('worker', worker => workers.push(worker.url()))
    await page.goto(`${independent.origin}/?mute=1`)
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
    if (production) await new Promise(resolve => production.httpServer.close(resolve))
    await independent?.close()
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await run()
