import { writeFile } from 'node:fs/promises'
import { expect } from 'playwright/test'
import { assertNoErrors, at, watchPage } from './review.mjs'

export const manifest = {
  description:
    'Planetory wizard: the front door, every step for a solid and a gas world, a globe that always turns and shows its leaders while the legend is pointed at, a choice and a count answered on the next frame with no loading text, all layers and the fold into and out of them, the reveal into the editor, New planet, shared links, phones and reduced motion',
  needs: 'client',
}

const SOLID_STEPS = ['seed', 'plates', 'terrain', 'climate', 'water', 'light', 'air', 'weather', 'orbit', 'layers']
const GAS_STEPS = ['seed', 'bands', 'flow', 'storms', 'light', 'orbit', 'layers']
/** Address keys that are view state, not the world. */
const VIEW_KEYS = new Set(['wizard', 'view', 'time', 'speed', 'zoom', 'q', 'quality', 'play', 'sky', 'off'])
const worldOf = url =>
  [...new URL(url).searchParams]
    .filter(([key]) => !VIEW_KEYS.has(key) && !key.startsWith('p.'))
    .sort()
    .map(pair => pair.join('='))
    .join('&')

export async function run({ browser, origin, artifacts }) {
  const metrics = {}
  const errors = []
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, ...options })
    const page = await context.newPage()
    watchPage(page, { errors })
    return { context, page }
  }
  const capture = (page, name) => page.screenshot({ path: artifacts.file(`${name}.png`) })
  /** Share of the stage a drawing inks at the least: the moons step shrinks the globe to fit the orbits, to under 2%; a blank stage reads 0. */
  const DRAWN = 0.01
  /** Share of drawn pixels: line art on the wizard's (transparent) canvas while it shows, else the editor's lit planet. */
  const lit = page =>
    page.evaluate(() => {
      const wizard = document.getElementById('wizard')
      const showing = wizard && !wizard.hidden && Number(getComputedStyle(wizard).opacity) > 0.5
      const canvas = showing
        ? wizard.querySelector('canvas')
        : document.querySelector('iframe[data-visible="true"]')?.contentDocument?.querySelector('canvas')
      if (!canvas || !canvas.width) return 0
      const w = 200,
        h = 125
      const small = new OffscreenCanvas(w, h),
        ctx = small.getContext('2d')
      ctx.drawImage(canvas, 0, 0, w, h)
      const pixels = ctx.getImageData(0, 0, w, h).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) if (showing ? pixels[i + 3] > 8 : pixels[i] + pixels[i + 1] + pixels[i + 2] > 60) count++
      return count / (w * h)
    })
  /** Watches the stage several times a second and keeps the darkest reading. */
  const watchStage = page => {
    let lowest = 1,
      stopped = false
    const loop = async () => {
      while (!stopped) {
        lowest = Math.min(lowest, await lit(page).catch(() => 1))
        await page.waitForTimeout(80).catch(() => undefined)
      }
    }
    const done = loop()
    return async () => {
      stopped = true
      await done
      return lowest
    }
  }
  const wizardState = page => page.evaluate(() => window.planetoryWizard.state())
  const settled = async page => {
    await expect.poll(async () => (await wizardState(page)).shown, { timeout: 60000 }).toBe(true)
    await expect.poll(async () => (await wizardState(page)).folding, { timeout: 10000 }).toBe(false)
    await page.waitForTimeout(1300)
  }
  const step = page => new URL(page.url()).searchParams.get('wizard')
  /**
   * Clicks `locator` inside one page task and reports whether the wizard's
   * drawing differs two frames later. The same two-frame wait without a
   * click first must leave it unchanged, so the change is the click's. The
   * globe's own turn is held meanwhile.
   */
  const answersNextFrame = async (page, locator) => {
    await locator.evaluate(e => e.setAttribute('data-probe', ''))
    return page.evaluate(async () => {
      const canvas = document.querySelector('.wz-canvas')
      const small = new OffscreenCanvas(240, 150),
        ctx = small.getContext('2d', { willReadFrequently: true })
      const sample = () => {
        ctx.clearRect(0, 0, 240, 150)
        ctx.drawImage(canvas, 0, 0, 240, 150)
        const data = ctx.getImageData(0, 0, 240, 150).data
        let hash = 0
        for (let i = 0; i < data.length; i++) hash = (Math.imul(hash, 31) + data[i]) | 0
        return hash
      }
      const twoFrames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      const target = document.querySelector('[data-probe]')
      target.removeAttribute('data-probe')
      window.planetoryWizard.freeze(true)
      await twoFrames()
      const idle = sample()
      await twoFrames()
      const still = sample() === idle
      const before = sample()
      target.click()
      await twoFrames()
      const changed = sample() !== before
      window.planetoryWizard.freeze(false)
      return { still, changed }
    })
  }
  /** Whether the wizard's drawing is different after `ms`. */
  const moves = (page, ms = 800) =>
    page.evaluate(async ms => {
      const canvas = document.querySelector('.wz-canvas')
      const small = new OffscreenCanvas(480, 300),
        ctx = small.getContext('2d', { willReadFrequently: true })
      const sample = () => {
        ctx.clearRect(0, 0, 480, 300)
        ctx.drawImage(canvas, 0, 0, 480, 300)
        return ctx.getImageData(0, 0, 480, 300).data
      }
      const before = sample()
      await new Promise(done => setTimeout(done, ms))
      const after = sample()
      return before.some((value, i) => value !== after[i])
    }, ms)
  const turn = async page => {
    const { turning, leaders } = await wizardState(page)
    return { turning, leaders }
  }
  /**
   * Clicks each of `clicks` (a selector, at a time after the first click) inside one page task and
   * records the drawing every frame until the globe-to-sheets fold has ended: how far it moved
   * from the frame before, and how much of it is drawn.
   */
  const fold = (page, clicks) =>
    page.evaluate(async clicks => {
      const canvas = document.querySelector('.wz-canvas')
      const w = 240,
        h = 150
      const small = new OffscreenCanvas(w, h),
        ctx = small.getContext('2d', { willReadFrequently: true })
      const sample = () => {
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(canvas, 0, 0, w, h)
        return ctx.getImageData(0, 0, w, h).data
      }
      const moved = (a, b) => {
        let sum = 0
        for (let i = 0; i < a.length; i += 4)
          sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3])
        return sum / (w * h * 4)
      }
      const drawn = data => {
        let count = 0
        for (let i = 3; i < data.length; i += 4) if (data[i] > 8) count++
        return count / (w * h)
      }
      const nextFrame = () => new Promise(done => requestAnimationFrame(done))
      const folding = () => window.planetoryWizard.state().folding
      await nextFrame()
      let previous = sample()
      const frames = []
      const start = performance.now()
      let pending = [...clicks],
        lastClick = start,
        clickFrame = 0
      document.querySelector(pending.shift().selector).click()
      let ended = 0
      while (performance.now() - start < 6000) {
        await nextFrame()
        const data = sample()
        frames.push({ moved: moved(data, previous), drawn: drawn(data), folding: folding() })
        previous = data
        if (pending.length && performance.now() - start >= pending[0].at) {
          document.querySelector(pending.shift().selector).click()
          lastClick = performance.now()
          clickFrame = frames.length
        }
        if (!frames.at(-1).folding && frames.some(f => f.folding) && ++ended > 2) break
      }
      const last = frames.findLastIndex(f => f.folding)
      const during = frames.slice(0, last + 1).map(f => f.moved)
      const median = [...during].sort((a, b) => a - b)[Math.floor(during.length / 2)] ?? 0
      return {
        folded: last >= 0,
        answered: frames.slice(0, 2).some(f => f.moved > 0),
        firstMove: frames[0].moved,
        lastMove: frames[last + 1]?.moved ?? 0,
        afterClickMove: clickFrame ? Math.max(...frames.slice(clickFrame, clickFrame + 2).map(f => f.moved)) : 0,
        beforeClickMove: clickFrame ? Math.max(...frames.slice(clickFrame - 3, clickFrame).map(f => f.moved)) : 0,
        moves: frames.map(f => Math.round(f.moved * 100) / 100),
        median,
        lowestDrawn: Math.min(...frames.map(f => f.drawn)),
        msAfterLastClick: Math.round(performance.now() - lastClick),
      }
    }, clicks)
  /** The fold answered the click, moved smoothly with no step at either end and never left the stage blank. */
  const smoothFold = (result, what) => {
    what = `${what} (moves ${result.moves.join(' ')})`
    expect(result.folded, `${what} folds`).toBe(true)
    expect(result.answered, `${what} answers on the next frame`).toBe(true)
    expect(result.firstMove, `${what} starts from the drawing on screen`).toBeLessThan(result.median)
    expect(result.lastMove, `${what} ends on the settled drawing`).toBeLessThan(result.median)
    expect(result.lowestDrawn, `${what} never blanks`).toBeGreaterThan(DRAWN)
  }
  /** While the wizard morphs, the page never says it is loading or drawing and shows no spinner. */
  const quietWhileChanging = page =>
    page.evaluate(async () => {
      const seen = new Set()
      let samples = 0
      const until = performance.now() + 2500
      while (performance.now() < until) {
        const text = document.body.innerText
        for (const word of ['Loading', 'Drawing', 'loading']) if (text.includes(word)) seen.add(word)
        for (const spinner of document.querySelectorAll('.spinner'))
          if (spinner.checkVisibility() && document.getElementById('wizard').contains(spinner)) seen.add('spinner')
        samples++
        await new Promise(done => setTimeout(done, 40))
      }
      return { samples, seen: [...seen] }
    })
  const checkBrand = async page => {
    const text = await page.evaluate(
      () => `${document.title} ${document.body.innerText} ${document.querySelector('.wz-canvas')?.getAttribute('aria-label') ?? ''}`,
    )
    expect(text).toContain('Planetory')
  }

  const checkKindLayout = async page => {
    const kinds = page.getByRole('radiogroup', { name: 'Kind', exact: true })
    const styles = page.getByRole('radiogroup', { name: 'Style', exact: true })
    const next = page.locator('.wz-next')
    const bounds = await kinds.boundingBox()
    const styleBounds = await styles.boundingBox()
    expect(styleBounds.y).toBeGreaterThanOrEqual(bounds.y + bounds.height)
    expect(styleBounds.x).toBeGreaterThanOrEqual(bounds.x)
    expect(styleBounds.x + styleBounds.width).toBe(bounds.x + bounds.width)
    expect(styleBounds.y + styleBounds.height).toBeLessThan((await next.boundingBox()).y)
    const tiles = await kinds.getByRole('radio').evaluateAll(nodes =>
      nodes.map(node => {
        const { width, height } = node.getBoundingClientRect()
        return [Math.round(width), Math.round(height)]
      }),
    )
    for (const [width, height] of tiles) {
      expect(Math.abs(width - tiles[0][0])).toBeLessThanOrEqual(1)
      expect(height).toBe(tiles[0][1])
    }
    const before = await next.boundingBox()
    await kinds.getByRole('radio', { name: 'Monsoon', exact: true }).click()
    await expect(styles).toHaveCount(0)
    expect(await next.boundingBox()).toEqual(before)
    await kinds.getByRole('radio', { name: 'Continents', exact: true }).click()
    await expect(styles).toBeVisible()
    // The seed is not asked for: the front door picks one.
    await expect(page.locator('#wizard input')).toHaveCount(0)
    await expect(page.locator('#wizard').getByRole('button', { name: 'Random' })).toHaveCount(0)
  }
  /** Where the card, its title and its buttons are: the same on every step. */
  const cardPlaces = page =>
    page.evaluate(() =>
      ['.wz-card', '.wz-top', '.wz-next'].map(selector => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect()
        return selector === '.wz-next' ? [y, height] : [x, y, width, height]
      }),
    )

  const { context, page } = await open()
  try {
    // The front door: no world in the address starts the wizard, with a drawing at once and a seed of its own choosing.
    await page.goto(at('/lab/planet-viewer.html', origin))
    await expect(page.locator('#wizard')).toBeVisible()
    await expect(page.locator('.wz-head nav')).toHaveCount(0)
    await expect(page.locator('.wz-card h2')).toHaveText('Planet type')
    await expect(page.locator('.wz-next')).toHaveText('Next')
    await expect.poll(() => lit(page), { timeout: 2000 }).toBeGreaterThan(DRAWN)
    const picked = new URL(page.url()).searchParams
    expect(picked.get('kind')).toBe('continents')
    expect(picked.get('seed')).toMatch(/^\d+$/)
    // The address keeps the seed, so a refresh shows the same planet; the bare address picks another.
    await page.reload()
    expect(new URL(page.url()).searchParams.get('seed')).toBe(picked.get('seed'))
    await page.goto(at('/lab/planet-viewer.html', origin))
    await expect(page.locator('#wizard')).toBeVisible()
    expect(new URL(page.url()).searchParams.get('seed')).not.toBe(picked.get('seed'))
    await settled(page)
    await checkBrand(page)
    // The rest of the walk is on one known world.
    await page.goto(at('/lab/planet-viewer.html?wizard=seed&kind=continents&seed=7', origin))
    await settled(page)
    await checkKindLayout(page)
    await settled(page)

    // Shrink the desktop window and expand it again. The last row of planets must clear Next.
    const desktop = page.viewportSize()
    await page.setViewportSize({ width: 420, height: 800 })
    await expect(page.getByRole('tab', { name: 'Step' })).toBeVisible()
    await page.setViewportSize(desktop)
    await expect(page.locator('.wz-card h2')).toBeVisible()
    await expect
      .poll(async () => {
        const tiles = await page.locator('.wz-card .kinds').boundingBox()
        const next = await page.locator('.wz-next').boundingBox()
        return next.y - (tiles.y + tiles.height)
      })
      .toBeGreaterThan(0)

    // How it works: a box of its own at the bottom of the column, under the card, open at first, as tall as its text;
    // its heading folds it down to that heading and it stays folded.
    const tech = page.locator('.wz-tech')
    await expect(tech.locator('dt').first()).toHaveText('Integer hash')
    const techBox = await tech.boundingBox(),
      cardBox = await page.locator('.wz-card').boundingBox(),
      stageBox = await page.locator('.wz-stage').boundingBox()
    expect(cardBox.y - stageBox.y).toBe(24)
    expect(techBox.y).toBeGreaterThan(cardBox.y + cardBox.height)
    expect(Math.round(stageBox.y + stageBox.height - (techBox.y + techBox.height))).toBe(24)
    // Text and scrollbar stay inside the box's rounded corners.
    const inset = await page.evaluate(() => {
      const box = document.querySelector('.wz-tech').getBoundingClientRect(),
        content = document.querySelector('.wz-tech-content').getBoundingClientRect()
      return { right: box.right - content.right, bottom: box.bottom - content.bottom }
    })
    expect(inset.right).toBeGreaterThanOrEqual(5)
    expect(inset.bottom).toBeGreaterThanOrEqual(12)
    await expect(page.locator('.wz-next')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#wizard').getByRole('tab')).toHaveCount(0)
    await page.locator('.wz-tech-toggle').click()
    await expect(page.locator('.wz-tech-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(tech.locator('dt').first()).toBeHidden()
    await page.locator('.wz-next').click()
    await expect(tech.locator('dt').first()).toBeHidden()
    await page.locator('.wz-tech-toggle').click()
    await expect(tech.locator('dt').first()).toHaveText('Spherical Voronoi cells')
    await page.goBack()
    await expect(tech.locator('dt').first()).toHaveText('Integer hash')

    // Walk every solid step with the Next button; each is in the address, and the card, its title and its buttons never move.
    const watching = watchStage(page)
    const places = await cardPlaces(page)
    for (const [index, id] of SOLID_STEPS.entries()) {
      if (index > 0) await page.locator('.wz-next').click()
      await expect.poll(() => step(page) ?? 'seed').toBe(id)
      expect(await cardPlaces(page), `${id} card in place`).toEqual(places)
      await settled(page)
      expect(await lit(page), `${id} drawn`).toBeGreaterThan(DRAWN)
      await checkBrand(page)
      await capture(page, `solid-${String(index + 1).padStart(2, '0')}-${id}`)
    }
    // Back and forward walk the steps.
    await page.goBack()
    await expect.poll(() => step(page)).toBe('orbit')
    await page.goForward()
    await expect.poll(() => step(page)).toBe('layers')

    // The plates step asks for a number of plates, seeded until the reader sets one.
    await page.locator('.wz-hit[data-layer=plates]').click()
    await expect.poll(() => step(page)).toBe('plates')
    await settled(page)
    const plates = page.locator('#wizard input[type=number]')
    const seededPlates = Number(await plates.inputValue())
    expect(seededPlates).toBeGreaterThanOrEqual(11)
    expect(seededPlates).toBeLessThanOrEqual(17)
    const more = page.locator('#wizard').getByRole('button', { name: 'More plates' })
    const plateAnswer = await answersNextFrame(page, more)
    expect(plateAnswer.still, 'the settled drawing holds still').toBe(true)
    expect(plateAnswer.changed, 'a plate more shows on the next frame').toBe(true)
    expect((await quietWhileChanging(page)).seen).toEqual([])
    expect(new URL(page.url()).searchParams.get('plates')).toBe(String(seededPlates + 1))
    await expect(plates).toHaveValue(String(seededPlates + 1))
    await settled(page)
    await capture(page, 'solid-plates-one-more')
    // The range is stated under the field; typing past either end clamps, and the button at that end is off.
    const fewer = page.locator('#wizard').getByRole('button', { name: 'Fewer plates' })
    const [low, high] = [Number(await plates.getAttribute('min')), Number(await plates.getAttribute('max'))]
    await expect(page.locator('#wizard .wz-note')).toHaveText(`Minimum ${low}, maximum ${high} plates.`)
    await plates.fill(String(high + 50))
    await plates.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('plates')).toBe(String(high))
    await expect(plates).toHaveValue(String(high))
    await expect(more).toBeDisabled()
    await expect(fewer).toBeEnabled()
    await plates.fill('0')
    await plates.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('plates')).toBe(String(low))
    await expect(plates).toHaveValue(String(low))
    await expect(fewer).toBeDisabled()
    await expect(more).toBeEnabled()
    // The seed's own count leaves the world a default world again.
    await plates.fill(String(seededPlates))
    await plates.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.has('plates')).toBe(false)
    await settled(page)
    // A legend row on the plate opens its step.
    await page.locator('.wz-hit[data-layer=climate]').click()
    await expect.poll(() => step(page)).toBe('climate')
    await settled(page)

    // The globe turns slowly on its axis, with no leaders. A legend row under the pointer or the keyboard focus
    // draws the leaders in while the globe keeps turning; with nothing on the legend they draw back.
    await page.mouse.move(8, 500)
    await expect.poll(() => turn(page)).toEqual({ turning: true, leaders: 0 })
    expect(await moves(page), 'the settled globe turns').toBe(true)
    await capture(page, 'solid-turning')
    await page.locator('.wz-hit[data-layer=terrain]').hover()
    await expect.poll(() => turn(page)).toEqual({ turning: true, leaders: 1 })
    expect(await moves(page), 'the globe keeps turning under its leaders').toBe(true)
    await capture(page, 'solid-legend-leaders')
    await page.mouse.move(8, 500)
    await expect.poll(() => turn(page)).toEqual({ turning: true, leaders: 0 })
    await page.locator('.wz-hit[data-layer=plates]').focus()
    await expect.poll(() => turn(page)).toEqual({ turning: true, leaders: 1 })
    await page.locator('.wz-hit[data-layer=plates]').blur()
    await expect.poll(() => turn(page)).toEqual({ turning: true, leaders: 0 })

    // A choice changes the drawing on the next frame, with no loading text or spinner while the data follows.
    await page.locator('.wz-hit[data-layer=terrain]').click()
    await expect.poll(() => step(page)).toBe('terrain')
    await settled(page)
    const before = page.url()
    const landAnswer = await answersNextFrame(page, page.locator('#wizard').getByRole('radio', { name: 'More', exact: true }))
    expect(landAnswer.still, 'the settled drawing holds still').toBe(true)
    expect(landAnswer.changed, 'more land shows on the next frame').toBe(true)
    await capture(page, 'solid-choice-morphing')
    expect((await quietWhileChanging(page)).seen).toEqual([])
    await settled(page)
    expect(new URL(page.url()).searchParams.get('seaLevel')).not.toBeNull()
    expect(worldOf(page.url())).not.toBe(worldOf(before))
    await expect(page.locator('#wizard').getByRole('radio', { name: 'More', exact: true })).toHaveAttribute('aria-checked', 'true')
    await capture(page, 'solid-choice-more-land')
    metrics.choice = await page.evaluate(() => window.planetoryWizard.metrics)
    // The choice survives a reload of the same address.
    await page.reload()
    await settled(page)
    await expect(page.locator('#wizard').getByRole('radio', { name: 'More', exact: true })).toHaveAttribute('aria-checked', 'true')

    // All layers opens from any step: the step's globe unrolls into the sheets.
    await page
      .locator('#wizard')
      .getByRole('button', { name: 'All layers' })
      .evaluate(e => e.setAttribute('data-test', 'layers'))
    metrics.openFold = await fold(page, [{ selector: '[data-test=layers]' }])
    smoothFold(metrics.openFold, 'opening All layers')
    await expect.poll(() => step(page)).toBe('layers')
    await settled(page)
    await capture(page, 'solid-all-layers')
    const chosen = worldOf(page.url())
    // Each sheet is a button: hover marks it, a click gathers the sheets into its step's globe, and the keyboard reaches it.
    await page.locator('.wz-hit[data-layer=water]').hover()
    await capture(page, 'solid-all-layers-hover-water')
    metrics.gatherFold = await fold(page, [{ selector: '.wz-hit[data-layer=water]' }])
    smoothFold(metrics.gatherFold, 'gathering into water')
    await expect.poll(() => step(page)).toBe('water')
    await settled(page)
    // A click mid-fold turns it back from where it is, with no jump and no second full fold.
    await page
      .locator('#wizard')
      .getByRole('button', { name: 'All layers' })
      .evaluate(e => e.setAttribute('data-test', 'layers'))
    metrics.interruptedFold = await fold(page, [{ selector: '[data-test=layers]' }, { selector: '.wz-hit[data-layer=climate]', at: 450 }])
    expect(metrics.interruptedFold.folded).toBe(true)
    expect(metrics.interruptedFold.afterClickMove, 'the turn continues from the drawing on screen').toBeLessThan(
      2 * metrics.interruptedFold.beforeClickMove,
    )
    expect(metrics.interruptedFold.lastMove).toBeLessThan(metrics.interruptedFold.median)
    expect(metrics.interruptedFold.msAfterLastClick, 'the fold turns back rather than queueing').toBeLessThan(1100)
    await expect.poll(() => step(page)).toBe('climate')
    await settled(page)
    await page.locator('#wizard').getByRole('button', { name: 'All layers' }).click()
    await expect.poll(() => step(page)).toBe('layers')
    await settled(page)
    await page.locator('.wz-hit[data-layer=terrain]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => step(page)).toBe('terrain')
    await page.locator('#wizard').getByRole('button', { name: 'All layers' }).click()
    await expect.poll(() => step(page)).toBe('layers')
    await settled(page)

    // The reveal: the sheets roll into the globe and the editor takes over with the same world.
    await page.waitForTimeout(6000)
    await page.locator('.wz-next').click()
    // Eight frames on the clock across the 2.9 s curl and the cross-fade after it.
    const revealed = Date.now()
    for (let frame = 0; frame < 8; frame++) {
      await page.waitForTimeout(Math.max(0, revealed + 100 + frame * 455 - Date.now()))
      await capture(page, `reveal-${frame}`)
    }
    await expect(page.locator('#wizard')).toBeHidden({ timeout: 120000 })
    expect(await watching(), 'the stage never went blank').toBeGreaterThan(DRAWN)
    expect(new URL(page.url()).searchParams.has('wizard')).toBe(false)
    expect(worldOf(page.url())).toBe(chosen)
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true')
    await expect(page.locator('#world-name')).toContainText('Continents')
    await page.waitForTimeout(600)
    await capture(page, 'solid-editor')
    metrics.solid = await page.evaluate(() => window.planetoryWizard.metrics)

    // The editor's New planet starts the wizard with the same kind and a new seed.
    await expect(page.getByRole('button', { name: 'New planet' })).toBeVisible()
    await page.getByRole('button', { name: 'New planet' }).hover()
    await capture(page, 'editor-new-planet')
    await page.getByRole('button', { name: 'New planet' }).click()
    await expect(page.locator('#wizard')).toBeVisible()
    await expect.poll(() => step(page)).toBe('seed')
    expect(new URL(page.url()).searchParams.get('kind')).toBe('continents')
    await settled(page)
    await capture(page, 'new-planet-wizard')
    // Back returns to the editor; forward to the wizard.
    await page.goBack()
    await expect(page.locator('#wizard')).toBeHidden()
    await page.goForward()
    await expect(page.locator('#wizard')).toBeVisible()
    // Skipping is always possible.
    await page.locator('#wizard').getByRole('button', { name: 'Skip to lab' }).click()
    await expect(page.locator('#wizard')).toBeHidden()
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })

    // A gas world, from a shared link.
    await page.goto(at('/lab/planet-viewer.html?wizard=seed&kind=giant&seed=5', origin))
    for (const [index, id] of GAS_STEPS.entries()) {
      if (index > 0) await page.locator('.wz-next').click()
      await expect.poll(() => step(page)).toBe(id)
      await settled(page)
      expect(await lit(page), `${id} drawn`).toBeGreaterThan(DRAWN)
      await checkBrand(page)
      await capture(page, id === 'layers' ? 'gas-all-layers' : `gas-${String(index + 1).padStart(2, '0')}-${id}`)
    }
    // Another kind, cold (nothing sketched for it), still answers on the next frame.
    await page.evaluate(() => window.planetoryWizard.forget())
    await page.locator('.wz-hit[data-layer=seed]').click()
    await expect.poll(() => step(page)).toBe('seed')
    await settled(page)
    const coldAnswer = await answersNextFrame(page, page.locator('#wizard').getByRole('radio', { name: 'Ice giant', exact: true }))
    expect(coldAnswer.still, 'the settled drawing holds still').toBe(true)
    expect(coldAnswer.changed, 'a cold new world shows on the next frame').toBe(true)
    expect((await quietWhileChanging(page)).seen).toEqual([])
    await settled(page)
    await page.locator('#wizard').getByRole('button', { name: 'All layers' }).click()
    await expect.poll(() => step(page)).toBe('layers')
    await settled(page)
    const gasWorld = worldOf(page.url())
    await page.waitForTimeout(4000)
    await page.locator('.wz-next').click()
    await expect(page.locator('#wizard')).toBeHidden({ timeout: 120000 })
    expect(worldOf(page.url())).toBe(gasWorld)
    await expect(page.locator('#world-name')).toContainText('Ice giant')
    metrics.gas = await page.evaluate(() => window.planetoryWizard.metrics)

    // A shared link into the middle of the wizard opens that step.
    await page.goto(at('/lab/planet-viewer.html?wizard=water&kind=continents&seed=7&liquid=tar', origin))
    await settled(page)
    await expect(page.locator('#wizard').getByRole('radio', { name: 'Tar', exact: true })).toHaveAttribute('aria-checked', 'true')
    // An editor link opens the editor.
    await page.goto(at('/lab/planet-viewer.html?kind=ice&seed=3', origin))
    await expect(page.locator('#wizard')).toBeHidden()
    await expect(page.locator('#world-name')).toContainText('Ice world')
  } finally {
    await context.close()
  }

  // Phones: the card below the drawing, nothing wider than the screen, the next action in view.
  const phone = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  try {
    const p = phone.page
    let phonePlaces
    for (const id of ['seed', 'terrain', 'weather', 'layers']) {
      await p.goto(at(`/lab/planet-viewer.html?wizard=${id}&kind=continents&seed=7`, origin))
      await settled(p)
      expect(await p.evaluate(() => document.scrollingElement.scrollWidth)).toBeLessThanOrEqual(390)
      await expect(p.locator('.wz-next')).toBeInViewport()
      expect(await lit(p)).toBeGreaterThan(DRAWN)
      await expect(p.locator('.wz-card h2')).toBeHidden()
      if (id === 'seed') {
        const grid = p.getByRole('radiogroup', { name: 'Kind', exact: true })
        const continents = grid.getByRole('radio', { name: 'Continents', exact: true })
        const popup = p.getByRole('dialog', { name: 'Planet style' })
        expect((await grid.boundingBox()).width).toBeGreaterThan(350)
        await expect(p.locator('.wz-top')).toContainText('Planet type')
        expect(await p.locator('.wz-skip path').evaluate(path => path.getTotalLength())).toBeGreaterThan(0)
        await continents.tap()
        await popup.getByRole('radio', { name: 'Cities' }).tap()
        await expect(popup).toBeHidden()
        expect(new URL(p.url()).searchParams.get('style')).toBe('lit')
        await continents.tap()
        await expect(popup.getByRole('radio', { name: 'Cities' })).toBeChecked()
        await p.keyboard.press('Escape')
        await grid.getByRole('radio', { name: 'Monsoon', exact: true }).tap()
        await expect(popup).toBeHidden()
        await continents.tap()
        await popup.getByRole('radio', { name: 'Uninhabited' }).tap()
        await p.setViewportSize({ width: 844, height: 390 })
        await expect(p.getByRole('tab', { name: 'Step' })).toBeVisible()
        await expect.poll(async () => (await p.locator('.wz-card').boundingBox()).x).toBe(422)
        await expect(p.locator('.wz-next')).toBeInViewport({ ratio: 1 })
        await continents.tap()
        await popup.getByRole('radio', { name: 'Uninhabited' }).tap()
        await capture(p, 'phone-landscape-seed')
        await p.setViewportSize({ width: 390, height: 844 })
      }
      await capture(p, `phone-${id}`)
      // The card's second tab swaps the step's text and choices for how it works. Only the body scrolls:
      // the card, its title and its buttons stay exactly where they are, on both tabs and every step.
      await expect(p.locator('.wz-tech')).toBeHidden()
      const places = await cardPlaces(p)
      phonePlaces ??= places
      expect(places, `${id} card in place`).toEqual(phonePlaces)
      const text = p.locator('.wz-body > .wz-text')
      if (id !== 'seed') await expect(text).toBeVisible()
      await p.getByRole('tab', { name: 'How it works' }).tap()
      await expect(p.locator('.wz-card dt').first()).toBeVisible()
      await expect(text).toHaveCount(0)
      await expect(p.locator('.wz-card .wz-choice')).toHaveCount(0)
      expect(await cardPlaces(p)).toEqual(phonePlaces)
      const scrolled = await p.evaluate(() => {
        const body = document.querySelector('.wz-body')
        body.scrollTop = 1e6
        const card = document.querySelector('.wz-card')
        return { body: body.scrollTop, card: card.scrollTop, controls: card.parentElement.scrollTop }
      })
      expect(scrolled.body).toBeGreaterThan(0)
      expect(scrolled.card + scrolled.controls).toBe(0)
      expect(await cardPlaces(p)).toEqual(phonePlaces)
      await expect(p.locator('.wz-next')).toBeInViewport({ ratio: 1 })
      expect(await p.evaluate(() => document.scrollingElement.scrollWidth)).toBeLessThanOrEqual(390)
      if (id === 'terrain') await capture(p, 'phone-terrain-how')
      await p.getByRole('tab', { name: 'Step' }).tap()
      await expect(p.locator('.wz-card dt')).toHaveCount(0)
    }
    await p.goto(at('/lab/planet-viewer.html?wizard=layers&kind=giant&seed=5', origin))
    await settled(p)
    await capture(p, 'phone-gas-layers')
    // On a phone a sheet is tapped like any button.
    await p.locator('.wz-hit[data-layer=flow]').tap()
    await expect.poll(() => step(p)).toBe('flow')
  } finally {
    await phone.context.close()
  }

  // Reduced motion: no draw-in, turn, fold or curl; the reveal cuts to the editor once it is ready.
  const still = await open({ reducedMotion: 'reduce' })
  try {
    const p = still.page
    // Opening and leaving All layers cut, with no fold.
    await p.goto(at('/lab/planet-viewer.html?wizard=terrain&kind=continents&seed=7', origin))
    await settled(p)
    // The globe does not turn, and keeps its leaders.
    expect(await turn(p)).toEqual({ turning: false, leaders: 1 })
    expect(await moves(p), 'reduced motion holds the globe still').toBe(false)
    await p.locator('#wizard').getByRole('button', { name: 'All layers' }).click()
    expect((await wizardState(p)).folding).toBe(false)
    await expect.poll(() => step(p)).toBe('layers')
    await p.locator('.wz-hit[data-layer=water]').click()
    expect((await wizardState(p)).folding).toBe(false)
    await expect.poll(() => step(p)).toBe('water')
    await p.goto(at('/lab/planet-viewer.html?wizard=layers&kind=continents&seed=7', origin))
    await settled(p)
    await expect(p.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120000 })
    const started = Date.now()
    await p.locator('.wz-next').click()
    await expect(p.locator('#wizard')).toBeHidden({ timeout: 10000 })
    metrics.reducedRevealMs = Date.now() - started
    expect(metrics.reducedRevealMs).toBeLessThan(1500)
  } finally {
    await still.context.close()
  }

  await writeFile(artifacts.file('metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`)
  assertNoErrors(errors)
}
