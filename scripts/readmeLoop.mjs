// Redraws the README's moving picture: one turn of a planet, as an animated WebP.
//   node scripts/readmeLoop.mjs
// Needs `img2webp`, from the webp tools (`brew install webp`).
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, statSync } from 'node:fs'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startSite } from './site.mjs'

const OUT = 'lab/landing/loop.webp'
const WIDTH = 720
const HEIGHT = 405
/** One turn. More frames turn more slowly and weigh more. */
const FRAMES = 96
/** Milliseconds each frame stays up. */
const DELAY = 90
/** WebP quality, 0 to 100. */
const QUALITY = 62

const frames = await promisify(mkdtemp)(join(tmpdir(), 'planetory-loop-'))
const site = await startSite()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  await page.goto(`${site.origin}/examples/smallest/standalone.html`, { waitUntil: 'commit' })
  await page.setContent('<!doctype html><body></body>')
  await page.evaluate(async count => {
    const { createLoop } = await import('/scripts/readmeLoopPage.js')
    window.drawFrame = await createLoop(count)
  }, FRAMES)
  const files = []
  for (let index = 0; index < FRAMES; index++) {
    await page.evaluate(i => window.drawFrame(i), index)
    files.push(join(frames, `${String(index).padStart(3, '0')}.png`))
    await page.screenshot({ path: files.at(-1) })
  }
  execFileSync('img2webp', ['-loop', '0', '-o', OUT, '-lossy', '-q', String(QUALITY), '-m', '6', '-d', String(DELAY), ...files])
  console.log(`${OUT} ${(statSync(OUT).size / 1024).toFixed(0)} kB`)
} finally {
  await browser.close()
  await site.close()
  await promisify(rm)(frames, { recursive: true, force: true })
}
