import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { assertNoErrors, imageDifference, watchPage } from './review.mjs'

const port = 5410
const only = process.argv[2]
const server = await createServer({
  cacheDir: 'node_modules/.cache/review-live-fields',
  server: { port, strictPort: true, open: false, watch: null, ws: false },
})
let browser
const results = []
try {
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--use-angle=metal',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
    ],
  })
  const page = await browser.newPage({ viewport: { width: 240, height: 240 } })
  const errors = watchPage(page)
  // Use a page with no application renderer, retaining Vite module resolution.
  const origin = `http://127.0.0.1:${port}`
  await page.route(`${origin}/review-live-fields`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(`${origin}/review-live-fields`)
  const cases = await page.evaluate(async () => {
    const { default: review } = await import('/tests/reviewLiveFieldsFixture.mjs')
    window.review = review
    return review.cases
  })
  for (const [kind, fields] of Object.entries(cases)) {
    if (only && only !== kind) continue
    for (const field of fields) {
      const { before, live, fresh, liveAccepted, keyAgrees } = await page.evaluate(
        ([kind, field]) => window.review.check(kind, field),
        [kind, field],
      )
      const png = value => Buffer.from(value.split(',')[1], 'base64')
      const difference = (a, b) => Promise.all(a.map((value, i) => imageDifference(page, png(value), png(b[i]))))
      const comparison = await difference(live, fresh)
      const visibleChange = await difference(live, before)
      const result = { kind, field: field.key, type: field.type, comparison, visibleChange, liveAccepted, keyAgrees }
      results.push(result)
      console.log(JSON.stringify(result))
      assertNoErrors(errors)
      // The GPU recolour uses quantized weights, which approximate the original baked map.
      const tolerance =
        field.type === 'color' && ['desert', 'tundra', 'rock', 'snow', 'grass', 'forest', 'jungle'].includes(field.key) ? 0.25 : 0.025
      if (!liveAccepted || !keyAgrees || comparison.some(value => value > tolerance)) process.exitCode = 1
      if (field.type === 'color' && field.key === 'sun' && Math.max(...visibleChange) < 0.1) process.exitCode = 1
    }
    await page.evaluate(() => window.review.release())
  }
} finally {
  await browser?.close()
  await server.close()
  await mkdir('.artifacts', { recursive: true })
  await writeFile('.artifacts/review-live-fields.json', JSON.stringify(results, null, 2) + '\n')
}
