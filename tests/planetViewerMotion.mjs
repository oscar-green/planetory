import { expect } from 'playwright/test'
import { muted, assertNoErrors, watchPage } from './review.mjs'

/** Best screen translation of a small central texture patch, not a transform-state assertion. */
export async function imageShift(page, before, after) {
  return page.evaluate(
    async ([before, after]) => {
      const pixels = async png => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
        const canvas = new OffscreenCanvas(image.width / 2, image.height / 2),
          context = canvas.getContext('2d')
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height }
      }
      const a = await pixels(before),
        b = await pixels(after),
        cx = Math.floor(a.width / 2),
        cy = Math.floor(a.height / 2)
      let best = { x: 0, y: 0, error: Infinity }
      for (let dy = -65; dy <= 65; dy++)
        for (let dx = -65; dx <= 65; dx++) {
          let error = 0
          for (let y = cy - 25; y < cy + 25; y += 3)
            for (let x = cx - 25; x < cx + 25; x += 3) {
              const i = (y * a.width + x) * 4,
                j = ((y + dy) * b.width + x + dx) * 4
              for (let k = 0; k < 3; k++) error += Math.abs(a.data[i + k] - b.data[j + k])
            }
          if (error < best.error) best = { x: dx, y: dy, error }
        }
      return best
    },
    [before.toString('base64'), after.toString('base64')],
  )
}
export async function centreSeam(page, png) {
  return page.evaluate(async png => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height),
      context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data,
      columns = []
    for (let x = 0; x < canvas.width - 1; x++) {
      let sum = 0
      for (let y = 0; y < canvas.height; y++) {
        const i = (y * canvas.width + x) * 4
        for (let k = 0; k < 3; k++) sum += Math.abs(data[i + k] - data[i + k + 4])
      }
      columns.push(sum / canvas.height)
    }
    const mean = columns.reduce((a, b) => a + b) / columns.length
    return { ratio: columns[Math.floor(canvas.width / 2) - 1] / mean, peak: columns.indexOf(Math.max(...columns)) }
  }, png.toString('base64'))
}
export async function checkViewerMotion({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 })
  const page = await context.newPage(),
    shifts = [],
    seams = [],
    errors = []
  watchPage(page, { errors })
  const open = async (extra = '') => {
    await page.goto(
      muted(
        `/lab/planet-viewer.html?kind=continents&seed=1&time=10000&view=globe&${extra.includes('zoom=') ? '' : 'zoom=2.4&'}${extra}`,
        origin,
      ),
    )
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
    await page.waitForTimeout(600)
  }
  try {
    for (const [dx, dy, extra] of [
      [24, 0, ''],
      [0, 24, ''],
      [24, 0, 'q=0,0,0.38268,0.92388'],
      [0, 24, 'q=0,0,0.38268,0.92388'],
    ]) {
      await open(extra)
      const box = await page.locator('#gesture').boundingBox(),
        cx = box.x + box.width / 2,
        cy = box.y + box.height / 2
      const clip = { x: cx - 160, y: cy - 160, width: 320, height: 320 }
      const before = await page.screenshot({ clip })
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      await page.mouse.move(cx + dx, cy + dy, { steps: 8 })
      await page.mouse.up()
      await page.waitForTimeout(300)
      const after = await page.screenshot({ clip }),
        shift = await imageShift(page, before, after)
      shifts.push({ dx, dy, ...shift })
      artifacts.summary({ shifts })
      expect(Math.abs(shift.x - dx), JSON.stringify(shifts)).toBeLessThan(5)
      expect(Math.abs(shift.y - dy), JSON.stringify(shifts)).toBeLessThan(5)
    }
    // One uninterrupted real drag passes the pole, with no stopped final step.
    await open('zoom=0.6')
    const gesture = page.locator('#gesture')
    const poleBox = await gesture.boundingBox()
    const readQ = () => new URL(page.url()).searchParams.get('q')?.split(',').map(Number) ?? [0, 0, 0, 1]
    let previous = readQ(),
      arc = 0,
      lastArc = 0
    await page.mouse.move(poleBox.x + poleBox.width / 2, poleBox.y + 30)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(poleBox.x + poleBox.width / 2, poleBox.y + 30 + ((poleBox.height - 60) * i) / 8, { steps: 8 })
      await page.waitForTimeout(140)
      const q = readQ()
      const length = Math.hypot(...previous) * Math.hypot(...q)
      lastArc = 2 * Math.acos(Math.min(1, Math.abs(q.reduce((sum, n, k) => sum + n * previous[k], 0)) / length))
      arc += lastArc
      previous = q
    }
    await page.mouse.up()
    expect(arc).toBeGreaterThan(Math.PI)
    expect(lastArc).toBeGreaterThan(0.1)
    // Shared orientation survives reload; both reset gestures return to identity.
    const shared = new URL(page.url()).searchParams.get('q')
    await page.reload()
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
    expect(new URL(page.url()).searchParams.get('q')).toBe(shared)
    await page.locator('details[data-section="view"] summary').click()
    await page.getByRole('button', { name: 'Reset orientation', exact: true }).click()
    await page.waitForTimeout(150)
    expect(new URL(page.url()).searchParams.has('q')).toBe(false)
    // Synthetic touch events also work: adding/releasing a finger causes no turn or zoom jump.
    const touch = async (type, id, x, y) => gesture.dispatchEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y })
    const zoomBefore = Number(new URL(page.url()).searchParams.get('zoom') ?? 1)
    await touch('pointerdown', 81, 500, 300)
    await touch('pointerdown', 82, 600, 300)
    await touch('pointermove', 82, 700, 300)
    await touch('pointerup', 82, 700, 300)
    await touch('pointermove', 81, 500, 300)
    await page.waitForTimeout(150)
    expect(Number(new URL(page.url()).searchParams.get('zoom'))).toBeCloseTo(zoomBefore * 2, 3)
    expect(new URL(page.url()).searchParams.has('q')).toBe(false)
    await touch('pointermove', 81, 530, 300)
    await touch('pointerup', 81, 530, 300)
    await page.waitForTimeout(150)
    expect(new URL(page.url()).searchParams.has('q')).toBe(true)
    await gesture.dblclick()
    await page.waitForTimeout(150)
    expect(new URL(page.url()).searchParams.has('q')).toBe(false)
    artifacts.summary({ shifts, poleArc: arc, lastPoleStep: lastArc })
    await open()
    const box = await page.locator('#gesture').boundingBox(),
      cx = box.x + box.width / 2,
      cy = box.y + box.height / 2
    const clip = { x: cx - 240, y: cy - 200, width: 480, height: 400 }
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    let stop = false
    const drag = (async () => {
      let i = 0
      while (!stop) {
        i++
        await page.mouse.move(cx + 160 * Math.sin(i / 35), cy + 70 * Math.sin(i / 60))
      }
    })()
    try {
      await page.waitForTimeout(300)
      for (let i = 0; i < 5; i++) {
        const png = await page.screenshot({ clip, path: artifacts.file(`motion-seam-${i}.png`) })
        seams.push(await centreSeam(page, png))
      }
    } finally {
      stop = true
      await drag
      await page.mouse.up()
    }
    artifacts.summary({ shifts, seams, poleArc: arc, lastPoleStep: lastArc })
    assertNoErrors(errors)
    expect(Math.max(...seams.map(s => s.ratio)), JSON.stringify(seams)).toBeLessThan(2.5)
  } finally {
    await context.close()
  }
}
export const manifest = { description: 'Screen-space planet drag and rotating split seam', needs: 'client' }
export const run = checkViewerMotion
