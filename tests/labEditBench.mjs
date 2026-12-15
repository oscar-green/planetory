import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { assertNoErrors, imageDifference, watchPage } from './review.mjs'

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    runs: { type: 'string', default: '3' },
    port: { type: 'string', default: '5402' },
    json: { type: 'string' },
    help: { type: 'boolean' },
  },
})
if (values.help) {
  console.log('npm run bench:lab -- [--only <kind|field>] [--runs <paced edits>] [--port <port>] [--json <file>]')
  console.log('Each case also runs one pair of consecutive edits with no added pause.')
  process.exit(0)
}
const runs = Number(values.runs)
const port = Number(values.port)
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer')
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port must be an integer from 1 to 65535')

const kinds = ['continents', 'giant', 'desert', 'ice']
const onlyKind = kinds.includes(values.only)
// Keep the baseline rebuild fields in the matrix when they become live.
const baselineNumbers = new Set([
  'seaLevel',
  'warmth',
  'moisture',
  'cloudCover',
  'storms',
  'windSpeed',
  'weatherChange',
  'plates',
  'airDensity',
  'bands',
  'turbulence',
  'contrast',
  'stormCount',
  'sunAzimuth',
  'sunElevation',
])
const colours = ['#fa367e', '#12d4eb', '#f9ca32', '#6220f0', '#59ed36', '#154ac2']
const fractions = [0.2, 0.8, 0.35, 0.65, 0.05, 0.95]
const timeout = 60_000
let requestCount = 0
const server = await createServer({
  cacheDir: resolve(`node_modules/.cache/lab-edit-bench-${port}`),
  resolve: {
    alias: {
      'planetory/worker': resolve('src/worker.ts'),
      'planetory/generator': resolve('src/generator/index.ts'),
      planetory: resolve('src/index.ts'),
      '../../dist': resolve('src'),
    },
  },
  server: { host: '127.0.0.1', port, strictPort: true, open: false, watch: null },
  plugins: [
    {
      name: 'lab-edit-bench-requests',
      configureServer(server) {
        // Count HTTP requests that reach Vite, including those from nested workers.
        server.middlewares.use((_request, _response, next) => {
          requestCount++
          next()
        })
      },
    },
  ],
})

// Runs in the parent page, so debounce and frame timing use the same clock.
function timeEdit(input, { colour, fraction, live, timeout }) {
  const stage = document.querySelector('#frames')
  const body = document.body
  const before = input.value
  if (colour) {
    input.value = colour === before ? '#ffffff' : colour
  } else {
    const min = Number(input.min),
      max = Number(input.max)
    input.value = String(min + fraction * (max - min))
    if (input.value === before) input.value = before === input.min ? input.max : input.min
  }
  const value = input.value
  if (value === before) throw new Error(`No alternate value for ${input.id}`)

  return new Promise((resolve, reject) => {
    let sawPreparing = false,
      newIframe = false,
      prepMs = null,
      elapsed,
      verify
    const preparing = () => body.dataset.preparing === 'true'
    const frames = () => stage.querySelectorAll('iframe').length
    const result = () => ({ value, started, elapsed: elapsed ?? performance.now() - started, newIframe, prepMs })
    const finish = error => {
      observer.disconnect()
      window.removeEventListener('message', onMessage)
      clearTimeout(deadline)
      verify?.(error ?? null)
      if (error) reject(new Error(error))
      else resolve(result())
    }
    const onMessage = event => {
      if (event.origin !== location.origin || event.data?.source !== 'planet-viewer-frame') return
      if (event.data.error) finish(event.data.error)
      if (event.data.ready && Number.isFinite(event.data.prepMs)) prepMs = event.data.prepMs
    }
    const observer = new MutationObserver(records => {
      sawPreparing ||= preparing() || records.some(record => record.oldValue === 'true')
      newIframe ||= records.some(record => [...record.addedNodes].some(node => node.nodeName === 'IFRAME'))
      if (!live && elapsed === undefined && sawPreparing && body.dataset.preparing === 'false' && frames() === 1) {
        elapsed = performance.now() - started
        // The observer can run before the benchmark sees the viewer's ready message.
        setTimeout(() => finish(), 0)
      }
      if (live && sawPreparing) finish(`Live edit started preparing: ${input.id}`)
    })
    observer.observe(body, { attributes: true, attributeFilter: ['data-preparing'], attributeOldValue: true })
    observer.observe(stage, { childList: true })
    window.addEventListener('message', onMessage)
    if (live) {
      // Keep observing while the caller captures the picture or starts the next edit.
      window.labEditChecks.push(new Promise(pass => (verify = pass)))
    }
    const deadline = live
      ? setTimeout(() => finish(elapsed === undefined ? 'Timed out waiting for two animation frames' : undefined), 500)
      : setTimeout(
          () => finish(sawPreparing ? 'Timed out waiting for preparation to finish' : 'Timed out waiting for preparation to start'),
          timeout,
        )
    const started = performance.now()
    input.dispatchEvent(new Event('input', { bubbles: true }))
    if (live) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          elapsed = performance.now() - started
          resolve(result())
        })
      })
    }
  })
}

async function benchmark(page, cdp, { kind, id, type, live }) {
  const stage = page.locator('#frames')
  const input = page.locator(`#${id}`)
  await page.goto(`http://127.0.0.1:${port}/lab/planet-viewer.html?kind=${kind}&seed=1&play=0`)
  await page.waitForFunction(
    () =>
      document.body.dataset.ready === 'true' &&
      document.body.dataset.preparing === 'false' &&
      document.querySelectorAll('#frames iframe').length === 1,
    null,
    { timeout },
  )
  await pause(1500)
  // The panel holds one subject at a time: open the one with this control.
  for (const tab of await page.locator('#rail [role=tab]').all()) {
    await tab.click()
    if (await input.count()) break
  }
  await page.evaluate(() => {
    window.labEditChecks = []
  })

  const clip = { ...(await stage.boundingBox()), scale: 1 }
  // Capture the fixed stage directly so the consecutive pair skips locator stability checks.
  const picture = async () => {
    const { data } = await cdp.send('Page.captureScreenshot', { clip, format: 'png', optimizeForSpeed: true })
    return Buffer.from(data, 'base64')
  }
  const pictures = [await picture()]
  const samples = []
  for (let index = 0; index < runs + 2; index++) {
    const rapid = index >= runs
    if (index > 0 && index <= runs) await pause(500)
    const requestsBefore = requestCount
    const measurement = await input.evaluate(timeEdit, {
      colour: type === 'colour' ? colours[index % colours.length] : undefined,
      fraction: fractions[index % fractions.length],
      live,
      timeout,
    })
    samples.push({ ...measurement, rapid, requests: requestCount - requestsBefore })
    pictures.push(await picture())
  }
  const errors = await page.evaluate(async () => (await Promise.all(window.labEditChecks)).filter(Boolean))
  if (errors.length) throw new Error(errors.join('\n'))
  for (const [index, sample] of samples.entries()) {
    const previous = samples[index - 1]
    sample.gapMs = previous ? sample.started - previous.started - previous.elapsed : null
    sample.imageDifference = await imageDifference(page, pictures[index], pictures[index + 1])
    sample.pictureChanged = sample.imageDifference > 0.001
  }
  return samples
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function summary({ kind, field, live, samples }) {
  const timings = samples.map(sample => sample.elapsed)
  const prep = samples.map(sample => sample.prepMs).filter(value => value !== null)
  const changed = samples.filter(sample => sample.pictureChanged).length
  const newFrames = samples.filter(sample => sample.newIframe).length
  const count = samples.length
  return {
    field,
    kind,
    mode: live ? 'live' : 'rebuild',
    'median ms': Math.round(median(timings)),
    'max ms': Math.round(Math.max(...timings)),
    'requests (median)': median(samples.map(sample => sample.requests)),
    'new iframe': `${newFrames}/${count}`,
    'prep ms (median)': prep.length ? Math.round(median(prep)) : '—',
    'picture changed': `${changed}/${count}`,
  }
}

let browser
const results = []
const errors = []
const viewport = { width: 1440, height: 900 }
try {
  await server.listen()
  const { NUMBER_FIELDS, COLOR_FIELDS, appliesTo } = await server.ssrLoadModule('/src/world.ts')
  const cases = kinds
    .flatMap(kind => {
      const full = kind === 'continents' || kind === 'giant'
      const colours = COLOR_FIELDS.filter(
        field => appliesTo(field, kind) && (full || field.group === 'land' || field.group === 'vegetation'),
      ).map(({ key, live }) => ({ kind, field: key, id: `colour-${key}`, type: 'colour', live }))
      const numbers = full
        ? NUMBER_FIELDS.filter(field => appliesTo(field, kind) && (!field.live || baselineNumbers.has(field.key))).map(({ key, live }) => ({
            kind,
            field: key,
            id: `field-${key}`,
            type: 'number',
            live,
          }))
        : []
      return [...colours, ...numbers]
    })
    .filter(({ kind, field, id }) => {
      if (!values.only) return true
      return onlyKind ? kind === values.only : field === values.only || id === values.only
    })
  if (!cases.length) throw new Error(`No benchmark cases match --only ${values.only}`)
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--mute-audio',
      '--use-angle=metal',
      '--disable-gpu-vsync',
    ],
  })
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  const cdp = await page.context().newCDPSession(page)
  watchPage(page, { errors })
  for (const test of cases) {
    if (results.at(-1)?.kind !== test.kind) console.error(`Benchmarking ${test.kind}…`)
    try {
      const samples = await benchmark(page, cdp, test)
      assertNoErrors(errors)
      results.push({ ...test, samples })
    } catch (error) {
      throw new Error(`${test.kind} / ${test.id}: ${error.message}`, { cause: error })
    }
  }
} finally {
  await browser?.close()
  await server.close()
}

const rows = results.map(summary)
console.table(rows)
if (values.json) await writeFile(values.json, JSON.stringify({ runs, viewport, rows, results }, null, 2) + '\n')
