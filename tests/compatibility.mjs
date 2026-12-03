import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createServer } from 'vite'
import { chromium, expect } from 'playwright/test'
import { WORLD_KINDS, newWorld, resolveWorld } from 'planetory'
import { generatePlanetPixels } from 'planetory/generator'
import { watchPage, assertNoErrors } from './review.mjs'
const version = JSON.parse(await readFile('node_modules/three/package.json', 'utf8')).version
const directory = resolve('.artifacts/compatibility', version)
await mkdir(directory, { recursive: true })
const canonical = {}
for (const kind of WORLD_KINDS) {
  const body = resolveWorld(newWorld(kind.id, 7)).body
  const pixels = generatePlanetPixels(body)
  const hash = createHash('sha256').update(JSON.stringify(body))
  hash.update(new Uint8Array(pixels.field.buffer, pixels.field.byteOffset, pixels.field.byteLength))
  if (pixels.biomes) hash.update(pixels.biomes)
  canonical[kind.id] = hash.digest('hex')
}
await writeFile(resolve(directory, 'canonical.json'), JSON.stringify(canonical, null, 2))
const server = await createServer({ optimizeDeps: { force: true }, server: { port: 0, open: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 })
  const errors = []
  watchPage(page, { errors })
  const measurements = []
  for (const [kind, bare] of ['continents', 'islands', 'giant'].flatMap(kind => [
    [kind, false],
    [kind, true],
  ])) {
    const name = kind + (bare ? '-bare' : '')
    await page.goto(
      `http://127.0.0.1:${server.httpServer.address().port}/tests/compatibility.html?mute=1&kind=${kind}${bare ? '&bare=1' : ''}`,
    )
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 180000 })
    await expect(page.locator('body')).toHaveAttribute('data-three', version.split('.')[1])
    const image = await page.locator('canvas').screenshot({ path: resolve(directory, `${name}.png`) })
    if (process.argv.includes('--compare')) {
      const baseline = await readFile(resolve('.artifacts/compatibility/0.185.1', `${name}.png`))
      const difference = await page.evaluate(
        async ([a, b]) => {
          const pixels = async source => {
            const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob())
            const canvas = new OffscreenCanvas(image.width, image.height),
              ctx = canvas.getContext('2d')
            ctx.drawImage(image, 0, 0)
            return ctx.getImageData(0, 0, image.width, image.height).data
          }
          const [left, right] = await Promise.all([pixels(a), pixels(b)])
          let changed = 0,
            maximum = 0,
            total = 0
          for (let i = 0; i < left.length; i++) {
            const delta = Math.abs(left[i] - right[i])
            if (delta) changed++
            maximum = Math.max(maximum, delta)
            total += delta
          }
          return { changedChannels: changed, maxChannelDelta: maximum, meanChannelDelta: total / left.length, channels: left.length }
        },
        [baseline.toString('base64'), image.toString('base64')],
      )
      assert.ok(difference.maxChannelDelta <= (bare ? 0 : 3), `Unexpected rendering difference: ${kind}, bare=${bare}`)
      measurements.push({ kind, bare, ...difference })
    }
  }
  if (process.argv.includes('--compare'))
    assert.deepEqual(canonical, JSON.parse(await readFile('.artifacts/compatibility/0.185.1/canonical.json', 'utf8')))
  assertNoErrors(errors)
  await writeFile(
    resolve(directory, 'result.json'),
    JSON.stringify({ version, browser: browser.version(), canonicalMatches: true, measurements }, null, 2),
  )
  console.log(JSON.stringify({ version, measurements }))
} finally {
  await browser?.close()
  await server.close()
}
