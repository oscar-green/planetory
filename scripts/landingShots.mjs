// Redraws the landing page's pictures.
//   node scripts/landingShots.mjs [name…]
// Each card links to a world in the lab: its picture is that link's planet.
// `hero` is the still behind the headline: the first frame of the page's own live planet.
import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { startSite } from './site.mjs'

/** Pixels on a side: twice a card's width on a desktop. */
const CARD = 560
/** The share of the lab's stage height that a card keeps, around its centre. */
const CROP = 0.86
/** Pixels on a side of the still. */
const HERO = 800
const only = process.argv.slice(2)
const wanted = name => !only.length || only.includes(name)
const save = async (path, data) => {
  await writeFile(resolve('.' + path), Buffer.from(data, 'base64'))
  console.log(path)
}

const site = await startSite()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
try {
  const context = await browser.newContext({ viewport: { width: 1900, height: 1200 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  // In every page and frame: a square of `source`, scaled to `size` pixels, as base64 WebP.
  await context.addInitScript(() => {
    window.toWebp = async (source, x, y, side, size) => {
      const picture = new OffscreenCanvas(size, size)
      const context = picture.getContext('2d')
      context.imageSmoothingQuality = 'high'
      context.drawImage(source, x, y, side, side, 0, 0, size, size)
      const blob = await picture.convertToBlob({ type: 'image/webp', quality: 0.86 })
      return new Promise(done => {
        const reader = new FileReader()
        reader.onload = () => done(reader.result.split(',')[1])
        reader.readAsDataURL(blob)
      })
    }
  })
  const page = await context.newPage()
  // Reduced motion holds the page's clock at zero, where a visitor's planet starts; `sky=0` leaves out the stars.
  await page.goto(`${site.origin}/?sky=0`)
  const cards = await page
    .locator('.worlds a')
    .evaluateAll(links => links.map(link => ({ href: link.href, image: new URL(link.querySelector('img').src).pathname })))
  if (wanted('hero')) {
    const still = page.locator('.hero-planet img')
    const image = new URL(await still.evaluate(image => image.src)).pathname
    await page.locator('.hero.live').waitFor({ timeout: 180000 })
    // Let high quality sample a full 16-frame jitter cycle before capturing the still.
    await page.evaluate(async () => {
      for (let i = 0; i < 16; i++) await new Promise(requestAnimationFrame)
    })
    // Only the planet: no old still, no fade into the page below.
    await page.addStyleTag({ content: '.hero-planet img, .hero::after { display: none }' })
    const box = await page.locator('.hero-planet').boundingBox()
    const side = Math.min(box.width, box.height)
    const clip = { x: box.x + (box.width - side) / 2, y: box.y + (box.height - side) / 2, width: side, height: side }
    const png = await page.screenshot({ clip })
    await save(
      image,
      await page.evaluate(
        async ([png, size]) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
          return window.toWebp(bitmap, 0, 0, bitmap.width, size)
        },
        [png.toString('base64'), HERO],
      ),
    )
  }
  for (const { href, image } of cards) {
    if (!wanted(basename(image, '.webp'))) continue
    await page.goto(`${href}&play=0`)
    await page.locator('#status', { hasText: /^Ready$/ }).waitFor({ timeout: 180000 })
    await page.waitForTimeout(1000)
    // A frame still preparing is transparent; the planet on screen is in the other one.
    const frame = await (await page.locator('iframe:not([style*="opacity: 0"])').first().elementHandle()).contentFrame()
    await save(
      image,
      await frame.evaluate(
        ([size, crop]) => {
          const source = document.querySelector('canvas')
          const side = source.height * crop
          return window.toWebp(source, (source.width - side) / 2, (source.height - side) / 2, side, size)
        },
        [CARD, CROP],
      ),
    )
  }
} finally {
  await browser.close()
  await site.close()
}
