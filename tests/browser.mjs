import { checkSolar } from './planetSolar.mjs'
import { checkStars } from './stars.mjs'
import { checkLabDrag } from './planetLabDrag.mjs'
import { checkLabLayout } from './planetLabLayout.mjs'
import { checkPlanetPreparation } from './planetPreparation.mjs'
import { checkViewerSwap } from './planetViewerSwap.mjs'
import { checkWizardFailure } from './planetWizardFailure.mjs'
import { checkViewerZoom } from './planetZoom.mjs'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { run as land } from './planetLandRecolour.mjs'
import { run as editor } from './planetViewer.mjs'
import { run as wizard } from './planetWizard.mjs'

const args = process.argv.slice(2)
const option = name => args[args.indexOf(name) + 1]
const only = args.includes('--only') ? option('--only') : undefined
const port = args.includes('--port') ? Number(option('--port')) : 5354
const gpu = args.includes('--gpu')
const repeat = args.includes('--repeat') ? Number(option('--repeat')) : 1
const checks = {
  wizard,
  stars: checkStars,
  editor,
  solar: checkSolar,
  land,
  zoom: checkViewerZoom,
  preparation: checkPlanetPreparation,
  drag: checkLabDrag,
  layout: checkLabLayout,
  'wizard-failure': checkWizardFailure,
}
if (only === 'swap') checks.swap = checkViewerSwap
if (only && !(only in checks)) throw new Error(`Unknown browser check: ${only}`)
if (!Number.isInteger(repeat) || repeat < 1) throw new Error('Repeat must be a positive integer')
const server = await createServer({
  cacheDir: resolve(`node_modules/.cache/browser-check-${port}`),
  server: { port, strictPort: true, open: false, watch: null, hmr: false },
})
await server.listen()
let browser
const results = []
const directory = resolve('.artifacts/browser')
mkdirSync(directory, { recursive: true })
try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--mute-audio',
      // Disabling Chrome's frame limiter can leave parallel shader compiles pending on Metal.
      ...(gpu ? ['--disable-backgrounding-occluded-windows', '--use-angle=metal', '--disable-gpu-vsync'] : []),
    ],
  })
  for (let iteration = 1; iteration <= repeat; iteration++) {
    for (const [name, check] of Object.entries(checks)) {
      if (only && name !== only) continue
      const destination = resolve(directory, `${name}-${iteration}`)
      mkdirSync(destination, { recursive: true })
      const measurements = []
      const result = { name, iteration, gpu, passed: false, measurements }
      try {
        await check({
          browser,
          origin: `http://127.0.0.1:${port}`,
          artifacts: {
            summary: value => measurements.push(value),
            file: name => resolve(destination, name),
          },
        })
        result.passed = true
      } catch (error) {
        result.error = String(error)
        process.exitCode = 1
      }
      results.push(result)
      writeFileSync(resolve(destination, 'result.json'), JSON.stringify(result, null, 2) + '\n')
      console.log(JSON.stringify(result))
    }
  }
} finally {
  await browser?.close()
  await server.close()
  writeFileSync(resolve(directory, `results-${only ?? 'all'}.json`), JSON.stringify(results, null, 2) + '\n')
}
