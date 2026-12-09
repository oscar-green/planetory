// Redraws the landing page's pictures. Each card links to a world in the lab;
// this opens the link, waits for the planet and saves it over the card's image.
//   node scripts/landingShots.mjs [name…]
import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { startSite } from './site.mjs'

/** Pixels on a side: twice a card's width on a desktop. */
const SIZE = 560
/** The share of the lab's stage height that a picture keeps, around its centre. */
const CROP = 0.86
const only = process.argv.slice(2)
const site = await startSite()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ viewport: { width: 1900, height: 1200 }, deviceScaleFactor: 1 })
  await page.goto(`${site.origin}/?mute=1`)
  const cards = await page
    .locator('.worlds a')
    .evaluateAll(links => links.map(link => ({ href: link.href, image: new URL(link.querySelector('img').src).pathname })))
  for (const { href, image } of cards) {
    if (only.length && !only.includes(basename(image, '.webp'))) continue
    await page.goto(`${href}&play=0`)
    await page.locator('#status', { hasText: /^Ready$/ }).waitFor({ timeout: 180000 })
    await page.waitForTimeout(1000)
    // A frame still preparing is transparent; the planet on screen is in the other one.
    const frame = await (await page.locator('iframe:not([style*="opacity: 0"])').first().elementHandle()).contentFrame()
    const data = await frame.evaluate(
      ([size, crop]) => {
        const source = document.querySelector('canvas')
        const side = source.height * crop
        const picture = new OffscreenCanvas(size, size)
        const context = picture.getContext('2d')
        context.imageSmoothingQuality = 'high'
        context.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, size, size)
        return picture.convertToBlob({ type: 'image/webp', quality: 0.86 }).then(
          blob =>
            new Promise(done => {
              const reader = new FileReader()
              reader.onload = () => done(reader.result.split(',')[1])
              reader.readAsDataURL(blob)
            }),
        )
      },
      [SIZE, CROP],
    )
    await writeFile(resolve('.' + image), Buffer.from(data, 'base64'))
    console.log(image)
  }
} finally {
  await browser.close()
  await site.close()
}
