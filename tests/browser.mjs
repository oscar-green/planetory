import { checkViewerZoom } from './planetZoom.mjs'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { run } from './planetViewer.mjs'
const server = await createServer({ server: { port: 5354, strictPort: true, open: false } })
await server.listen()
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio'],
})
const directory = resolve('.artifacts/browser')
mkdirSync(directory, { recursive: true })
try {
  await run({
    browser,
    origin: 'http://127.0.0.1:5354',
    artifacts: { summary: value => console.log(JSON.stringify(value)), file: name => resolve(directory, name) },
  })
  await checkViewerZoom({ browser, origin: 'http://127.0.0.1:5354', artifacts: { file: name => resolve(directory, name) } })
  console.log('Lab browser checks passed')
} finally {
  await browser.close()
  await server.close()
}
