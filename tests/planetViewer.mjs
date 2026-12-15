import { readFile } from 'node:fs/promises'
import { checkViewerSwap, clockSeconds } from './planetViewerSwap.mjs'
import { checkViewerMotion } from './planetViewerMotion.mjs'
import { expect } from 'playwright/test'
import { assertNoErrors, at, watchPage, imageDifference } from './review.mjs'

export const manifest = {
  description: 'Planetory: every kind draws, colours, moons, rings, spinner, sharing, import errors and layouts',
  needs: 'client',
}

const KINDS = [
  ['continents', 'Continents'],
  ['monsoon', 'Monsoon'],
  ['steppe', 'Cold steppe'],
  ['islands', 'Ocean islands'],
  ['alien', 'Alien biosphere'],
  ['desert', 'Hot desert'],
  ['ice', 'Ice world'],
  ['dark', 'Dark cold world'],
  ['giant', 'Banded giant'],
  ['ice-giant', 'Ice giant'],
  ['hot-giant', 'Hot giant'],
]

export async function run({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true })
  const page = await context.newPage(),
    errors = [],
    consoleText = []
  watchPage(page, { errors })
  page.on('console', message => consoleText.push(message.text()))
  const body = page.locator('body')
  const frame = () => page.frameLocator('iframe[data-visible="true"]').locator('body')
  const ready = async () => {
    await expect(body).toHaveAttribute('data-ready', 'true', { timeout: 300000 })
    await expect(body).toHaveAttribute('data-preparing', 'false', { timeout: 300000 })
    await expect(page.locator('iframe')).toHaveCount(1)
    await page.waitForTimeout(500)
  }
  const capture = async name => page.screenshot({ path: artifacts.file(`${name}.png`) })
  const stage = () => page.locator('#frames').screenshot()
  const differs = async (a, b) => imageDifference(page, a.toString('base64'), b.toString('base64'))
  /** Share of lit pixels in the middle of the stage: the planet is drawn. */
  const litShare = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('iframe[data-visible="true"]')?.contentDocument?.querySelector('canvas')
      if (!canvas) return 0
      const small = new OffscreenCanvas(32, 32),
        ctx = small.getContext('2d')
      ctx.drawImage(canvas, canvas.width * 0.35, canvas.height * 0.35, canvas.width * 0.3, canvas.height * 0.3, 0, 0, 32, 32)
      const pixels = ctx.getImageData(0, 0, 32, 32).data
      let lit = 0
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 40) lit++
      return lit / 1024
    })
  /** Open one subject of the panel; the panel then holds only that subject. */
  const openSubject = async name => {
    await page.locator(`#tab-${name}`).click()
    return page.locator('#controls')
  }
  const subjects = () =>
    page.locator('#rail [role=tab]').evaluateAll(all => all.map(t => `${t.id.slice(4)}:${t.getAttribute('aria-selected')}`))
  const setRange = (selector, value) =>
    page.locator(selector).evaluate((input, value) => {
      input.value = String(value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)
  const setColour = (selector, value) =>
    page.locator(selector).evaluate((input, value) => {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)
  const builds = async () => Number(await body.getAttribute('data-build'))

  try {
    await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=1&time=600', origin))
    await ready()
    // Clock ticks must leave the resolved world (and its temporal history) alone.
    const playing = await (await page.locator('iframe').elementHandle()).contentFrame()
    const unchanged = await playing.evaluate(async () => {
      const { inspectFrame } = await import('/lab/viewer/frame.ts')
      const { system, time } = inspectFrame()
      const world = system.resolved
      for (let frame = 0; frame < 60 && inspectFrame().time === time; frame++) await new Promise(requestAnimationFrame)
      return inspectFrame().time > time && inspectFrame().system.resolved === world
    })
    expect(unchanged).toBe(true)
    // The clock runs on screen; the address leaves it out while playing, so it stays still.
    await expect.poll(async () => clockSeconds(await page.locator('#time').textContent())).toBeGreaterThan(600)
    await expect.poll(() => new URL(page.url()).searchParams.has('time')).toBe(false)
    await expect(page.locator('#time')).toHaveText(/^0:1\d:\d\d$/)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect(page.locator('#metrics')).toContainText('GPU')
    await expect(page.locator('#metrics')).toHaveText(/frame p95 [\d.]+ ms · [1-9]\d* draws/)
    await expect(page).toHaveTitle('Planetory')
    await capture('00-default')

    // The panel opens on World; a solid world has eight subjects.
    expect(await subjects()).toEqual([
      'world:true',
      'climate:false',
      'land:false',
      'sea:false',
      'sky:false',
      'night:false',
      'moons:false',
      'light:false',
    ])
    // A subject counts what was changed in it, and its reset puts that back.
    await openSubject('land')
    await setRange('#field-desert', 0.4)
    await expect(page.locator('#reset-land')).toHaveText('1 changed')
    // A description opens from its (i) only: on hover, and pinned by a click.
    const about = page.getByRole('button', { name: 'About desert' })
    await page.locator('#field-desert').hover()
    await expect(page.locator('#field-desert-help')).toBeHidden()
    await about.hover()
    await expect(page.locator('#field-desert-help')).toContainText('Dry land')
    await about.click()
    await page.locator('#tab-land').hover()
    await expect(page.locator('#field-desert-help')).toBeVisible()
    await about.click()
    await page.locator('#tab-land').hover()
    await expect(page.locator('#field-desert-help')).toBeHidden()
    await page.getByRole('button', { name: 'Reset land' }).click()
    await expect(page.locator('#reset-land')).toBeHidden()
    await expect.poll(() => new URL(page.url()).searchParams.has('desert')).toBe(false)
    const beforeWeather = await builds()
    await openSubject('sky')
    await expect(page.locator('#parameter-weatherSpeed')).toHaveCount(0)
    await setRange('#field-windSpeed', 1.5)
    await setRange('#field-weatherChange', 0.5)
    await setRange('#field-storms', 0)
    await expect(page.locator('#reset-sky')).toHaveText('3 changed')
    await expect.poll(() => new URL(page.url()).searchParams.get('windSpeed')).toBe('1.5')
    expect(await builds()).toBe(beforeWeather)
    await page.locator('#reset-sky').click()
    await expect(page.locator('#reset-sky')).toBeHidden()
    // All aurora controls share the Night reset and edit the visible frame live.
    const beforeAurora = await builds()
    await openSubject('night')
    await setRange('#field-aurora', 1)
    await setRange('#field-auroraSpread', 1.35)
    await setRange('#field-auroraWidth', 1.75)
    await setRange('#field-auroraMotion', 0)
    await setColour('#colour-aurora', '#29a7ff')
    await setColour('#colour-auroraTop', '#c68aff')
    await expect(page.locator('#reset-night')).toHaveText('6 changed')
    await expect.poll(() => new URL(page.url()).searchParams.get('c.auroraTop')).toBe('c68aff')
    expect(await builds()).toBe(beforeAurora)
    await page.locator('#reset-night').click()
    await expect(page.locator('#reset-night')).toBeHidden()
    await expect.poll(() => new URL(page.url()).searchParams.has('c.aurora')).toBe(false)
    await openSubject('land')
    // Search gathers matching settings from every subject; Escape returns to the open one.
    await page.locator('#find').fill('cloud cover')
    await expect(page.locator('#field-cloudCover')).toBeVisible()
    await expect(page.locator('#parameter-cloudCover')).toBeVisible()
    await expect(page.locator('#field-storms')).toBeHidden()
    await capture('search')
    await page.locator('#find').press('Escape')
    await expect(page.locator('#field-desert')).toBeVisible()
    await openSubject('world')

    // Every kind draws a planet, and switching keeps the seed.
    for (const [id, label] of KINDS) {
      const before = await builds(),
        kind = page.getByRole('radio', { name: label, exact: true })
      if ((await kind.getAttribute('aria-checked')) !== 'true') {
        await kind.click()
        await expect.poll(builds).toBeGreaterThan(before)
        await ready()
      }
      expect(new URL(page.url()).searchParams.get('kind') ?? 'continents').toBe(id)
      expect(await litShare(), id).toBeGreaterThan(0.5)
      await capture(`kind-${id}`)
    }

    // The hot giant's halo responds live to Sky → Air density.
    await openSubject('sky')
    const hotGiantBuilds = await builds()
    await expect(page.locator('#field-airDensity')).toHaveValue('1.4')
    await setRange('#field-airDensity', 0)
    await expect.poll(() => new URL(page.url()).searchParams.get('airDensity')).toBe('0')
    expect(await builds()).toBe(hotGiantBuilds)
    await page.getByRole('button', { name: 'Reset sky' }).click()
    await expect(page.locator('#field-airDensity')).toHaveValue('1.4')
    await expect.poll(() => new URL(page.url()).searchParams.has('airDensity')).toBe(false)
    await openSubject('world')

    // A generator field prepares again; the spinner shows and the old picture stays up.
    await page.getByRole('radio', { name: 'Continents', exact: true }).click()
    await ready()
    await openSubject('sea')
    const plain = await stage()
    let lowest = 1
    const watch = setInterval(async () => {
      lowest = Math.min(lowest, await litShare().catch(() => 1))
    }, 50)
    await setRange('#field-seaLevel', 0.7)
    await expect(page.locator('#preparing')).toBeVisible()
    await expect(page.locator('.control.waiting')).toHaveCount(1)
    await expect(page.locator('#preparing .spinner')).toBeVisible()
    await capture('spinner')
    await ready()
    clearInterval(watch)
    expect(lowest, 'stage went blank while preparing').toBeGreaterThan(0.3)
    expect(new URL(page.url()).searchParams.get('seaLevel')).toBe('0.7')
    const painted = await stage()
    expect(await differs(plain, painted)).toBeGreaterThan(0.5)
    await capture('sea-level')
    // Colours apply without a new frame.
    const sunBuilds = await builds()
    await openSubject('sky')
    await setColour('#colour-clouds', '#ff9a3c')
    await openSubject('light')
    await setColour('#colour-sun', '#ffb070')
    await page.waitForTimeout(800)
    expect(await builds()).toBe(sunBuilds)
    expect(await differs(painted, await stage())).toBeGreaterThan(0.5)
    await openSubject('land')
    await capture('colour-pickers')
    // Reset returns to the default colour.
    await openSubject('sky')
    await page.locator('#colour-clouds').locator('..').getByRole('button').click()
    await ready()
    expect(new URL(page.url()).searchParams.has('c.clouds')).toBe(false)

    // Land colours apply live, and match a fresh build of the same world by day and by night.
    // Temporal sharpening is off: its history settles over a second or two and
    // keeps a jitter ripple, which this exact comparison would read as colour.
    for (const extra of ['', '&style=lit&view=night']) {
      await page.goto(at(`/lab/planet-viewer.html?kind=desert&seed=3&time=600&play=0&off=temporal${extra}`, origin))
      await ready()
      await openSubject('land')
      const built = await stage(),
        landBuilds = await builds()
      await setColour('#colour-desert', '#d0306a')
      await setColour('#colour-rock', '#30a0d0')
      await openSubject('climate')
      await setColour('#colour-snow', '#ffcc00')
      await page.waitForTimeout(800)
      expect(await builds()).toBe(landBuilds)
      const live = await stage()
      expect(await differs(built, live)).toBeGreaterThan(0.5)
      await page.reload()
      await ready()
      expect(await differs(live, await stage()), `live land colours${extra}`).toBeLessThan(0.1)
    }
    await capture('colour-land')
    await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=1&time=600&play=0', origin))
    await ready()

    // Moons and rings.
    const bodies = await openSubject('moons')
    for (const count of ['0', '3']) {
      await bodies.getByRole('radio', { name: count, exact: true }).click()
      await expect(frame()).toHaveAttribute('data-moons', count)
    }
    await page.goto(at('/lab/planet-viewer.html?kind=giant&seed=4&moons=3&view=wide&time=900&play=0', origin))
    await ready()
    await expect(frame()).toHaveAttribute('data-moons', '3')
    await expect(frame()).toHaveAttribute('data-ring-bands', '0')
    await capture('moons-3-rings-0')
    const ringless = await stage()
    expect(await subjects()).toEqual(['world:true', 'bands:false', 'sky:false', 'moons:false', 'light:false'])
    // Band colours are live: no new frame, and the picture a fresh build of the edited world draws.
    await openSubject('bands')
    const gasBuilds = await builds()
    await setColour('#colour-band3', '#e05a8a')
    await page.waitForTimeout(800)
    expect(await builds()).toBe(gasBuilds)
    const recoloured = await stage()
    expect(await differs(ringless, recoloured)).toBeGreaterThan(0.5)
    await page.reload()
    await ready()
    expect(await differs(recoloured, await stage())).toBeLessThan(0.05)
    await page.goto(at('/lab/planet-viewer.html?kind=giant&seed=4&moons=3&view=wide&time=900&play=0', origin))
    await ready()
    await openSubject('moons')
    await page.getByRole('button', { name: 'Add a ring' }).click()
    await page.getByRole('button', { name: 'Add a band' }).click()
    await expect(frame()).toHaveAttribute('data-ring-bands', '2')
    await setColour('#ring-1-color', '#7fa7c9')
    await setRange('#ring-0-opacity', 0.9)
    await page.waitForTimeout(600)
    expect(await differs(ringless, await stage())).toBeGreaterThan(0.5)
    expect(new URL(page.url()).searchParams.get('rings')?.split(',')).toHaveLength(2)
    await capture('moons-3-rings-2')
    await page.getByRole('radio', { name: '0', exact: true }).click()
    await expect(frame()).toHaveAttribute('data-moons', '0')
    await capture('moons-0-rings-2')

    // The link replays the same world after a reload.
    const link = page.url()
    await page.reload()
    await ready()
    expect(page.url()).toBe(link)
    await expect(frame()).toHaveAttribute('data-ring-bands', '2')

    // Export, then import: a broken file says what is wrong; a good one switches world.
    const share = page.locator('#share-menu')
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await capture('share')
    const download = page.waitForEvent('download')
    await share.getByRole('button', { name: 'Export world' }).click()
    const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    expect(exported).toMatchObject({ format: 'planetory-world', version: 1, kind: 'giant', seed: 4, moons: 0 })
    expect(exported.rings).toHaveLength(2)
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await share.getByRole('button', { name: 'Import world' }).click()
    await page.locator('#import-text').fill('{"format":"planetory-world","version":1,"kind":"ice","seed":3,"seaLevel":4}')
    await page.locator('#import-form').getByRole('button', { name: 'Import' }).click()
    await expect(page.locator('#import-error')).toHaveText('seaLevel must be a number from 0.05 to 0.75 (got 4)')
    await capture('import-error')
    await page.locator('#import-text').fill(JSON.stringify({ ...exported, kind: 'ice-giant', seed: 12 }))
    await page.locator('#import-form').getByRole('button', { name: 'Import' }).click()
    await expect(page.locator('#import')).not.toBeVisible()
    await ready()
    expect(new URL(page.url()).searchParams.get('kind')).toBe('ice-giant')

    // Quality tiers and the night framing.
    await page.goto(at('/lab/planet-viewer.html?kind=continents&seed=8&style=lit&view=night&time=300', origin))
    await ready()
    await capture('night-lights')
    const view = page.getByRole('toolbar', { name: 'View' })
    for (const quality of ['Low', 'Medium', 'High']) {
      await view.getByRole('button', { name: /^Quality/ }).click()
      await page.getByRole('radio', { name: quality, exact: true }).click()
      await ready()
      expect(new URL(page.url()).searchParams.get('quality') ?? 'high').toBe(quality.toLowerCase())
    }
    // The camera menu opens over its button and picks a framing.
    await view.getByRole('button', { name: /^Camera/ }).click()
    const menu = await page.locator('#camera-menu').boundingBox(),
      opener = await page.locator('#camera').boundingBox()
    expect(menu.y + menu.height).toBeLessThanOrEqual(opener.y)
    await capture('camera-menu')
    await page.getByRole('radio', { name: 'Wide', exact: true }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('view')).toBe('wide')
    await expect(page.locator('#camera-menu')).toHaveCount(1)
    await expect(page.locator('#camera-menu')).toBeHidden()

    // The transport stays inside the stage, on one line at this width.
    const bar = await view.boundingBox(),
      stageBox = await page.locator('#stage').boundingBox()
    expect(bar.x).toBeGreaterThanOrEqual(stageBox.x)
    expect(bar.x + bar.width).toBeLessThanOrEqual(stageBox.x + stageBox.width)
    expect(bar.height).toBeLessThan(60)

    // Narrow window: panel below the stage, nothing wider than the screen.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(600)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await capture('narrow')
    await openSubject('land')
    await page.locator('#colour-forest').scrollIntoViewIfNeeded()
    await capture('narrow-colours')

    // Keyboard: arrows walk the subjects, and Tab goes from the rail into the open one.
    await page.setViewportSize({ width: 1280, height: 800 })
    await openSubject('world')
    await page.locator('#tab-world').focus()
    await page.keyboard.press('ArrowDown')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('tab-climate')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('radio')

    assertNoErrors(errors)
  } finally {
    await context.close()
  }
  await checkViewerMotion({ browser, origin, artifacts })
  await checkViewerSwap({ browser, origin, artifacts })
}
