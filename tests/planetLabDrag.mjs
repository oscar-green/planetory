import { expect } from 'playwright/test'
import { assertNoErrors, watchPage } from './review.mjs'

export async function checkLabDrag({ browser, origin, artifacts }) {
  const page = await browser.newPage({ viewport: { width: 900, height: 680 } })
  const errors = watchPage(page)
  const objects = ['Buffer', 'Framebuffer', 'Program', 'Renderbuffer', 'Shader', 'Texture', 'VertexArray']
  await page.addInitScript(objects => {
    const counts = Object.fromEntries(objects.map(name => [name, new Set()]))
    const prototype = WebGL2RenderingContext.prototype
    for (const name of objects) {
      const create = prototype[`create${name}`]
      const remove = prototype[`delete${name}`]
      prototype[`create${name}`] = function (...args) {
        const object = create.apply(this, args)
        if (object) counts[name].add(object)
        return object
      }
      prototype[`delete${name}`] = function (object) {
        counts[name].delete(object)
        return remove.call(this, object)
      }
    }
    window.countGlObjects = () => Object.fromEntries(objects.map(name => [name, counts[name].size]))
  }, objects)
  try {
    await page.goto(`${origin}/lab/planet-viewer.html?kind=continents&seed=1&quality=low&play=0&mute=1`)
    const body = page.locator('body')
    const settled = async () => {
      await expect(body).toHaveAttribute('data-ready', 'true', { timeout: 30000 })
      await expect(body).toHaveAttribute('data-preparing', 'false', { timeout: 30000 })
    }
    await settled()
    const frames = page.locator('#frames iframe')
    const frame = await (await frames.elementHandle()).contentFrame()
    await page.locator('#tab-sea').click()
    const slider = page.locator('#field-seaLevel')
    const input = (element, value) => {
      element.value = String(value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    // Warm program and renderer caches on a preceding in-frame replacement.
    await slider.evaluate(input, 0.49)
    await settled()
    const builds = async () => Number(await body.getAttribute('data-build'))
    const beforeBuilds = await builds()
    const before = await frame.evaluate(() => window.countGlObjects())
    const count = 180
    await slider.evaluate(async (element, count) => {
      for (let i = 0; i < count; i++) {
        element.value = (0.25 + 0.01 * (i % 40)).toFixed(2)
        element.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(resolve => setTimeout(resolve, 16))
      }
    }, count)
    await settled()
    const after = await frame.evaluate(() => window.countGlObjects())
    const newBuilds = (await builds()) - beforeBuilds
    artifacts.summary({ inputs: count, newBuilds, before, after })
    expect(newBuilds).toBe(1)
    expect(after).toEqual(before)
    await expect(frames).toHaveCount(1)
    assertNoErrors(errors)
  } finally {
    await page.close()
  }
}
