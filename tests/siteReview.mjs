import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect } from 'playwright/test'
import { markdownFiles } from '../scripts/docs.mjs'
import { watchPage, assertNoErrors, imageDifference } from './review.mjs'
export const directory = resolve('.artifacts/docs-site')
const pages = () => markdownFiles().map(file => file.slice(5, -3))
const urlFor = name => `/docs/${name === 'index' ? '' : name}`
const ready = page => expect(page.locator('.vp-doc h1')).toBeVisible()
const shot = (page, name) => page.screenshot({ path: resolve(directory, `${name}.png`) })
/** The landing page: three ways in, pictures of worlds and a live planet behind the headline. */
async function checkLanding(browser, page, origin, suffix) {
  await page.goto(`${origin}/`)
  await expect(page).toHaveTitle(/^Planetory/)
  await expect(page.locator('h1')).toHaveText('Procedural planets for three.js')
  for (const [name, href] of [
    [/^Builder/, /\/lab\/planet-viewer\.html$/],
    [/^Lab/, /\/lab\/planet-viewer\.html\?kind=continents/],
    [/^Docs/, /\/docs\/$/],
  ]) {
    await expect(page.locator('header nav').getByRole('link', { name })).toHaveAttribute('href', href)
    await expect(page.locator('.sites').getByRole('link', { name })).toHaveAttribute('href', href)
  }
  for (const href of new Set(await page.locator('a[href]').evaluateAll(links => links.map(link => link.href)))) {
    if (new URL(href).origin !== origin) continue
    const response = await page.request.get(href)
    assert.ok(response.ok(), `Broken landing link ${href}: ${response.status()}`)
  }
  // The code shown is the tested first example.
  assert.equal(
    await page.locator('#first-planet').textContent(),
    readFileSync('examples/smallest/main.js', 'utf8').split('\n').slice(0, 11).join('\n'),
  )
  // The page comes first: a still of the planet is in the markup, and the planet's code waits for the load event.
  const still = page.locator('.hero-planet img')
  assert.ok(await still.evaluate(image => image.complete && image.naturalWidth === 800))
  await expect(page.locator('.hero.live')).toBeVisible({ timeout: 180000 })
  const timing = await page.evaluate(() => ({
    loaded: performance.getEntriesByType('navigation')[0].loadEventStart,
    still: performance.getEntriesByType('resource').find(entry => /\/hero[^/]*\.webp$/.test(entry.name))?.startTime,
    planet: performance.getEntriesByType('resource').find(entry => /\/planet[^/]*\.(ts|js)$/.test(entry.name))?.startTime,
  }))
  assert.ok(
    timing.still < timing.loaded && timing.planet >= timing.loaded,
    `The planet did not wait for the page: ${JSON.stringify(timing)}`,
  )
  // The live planet replaces the still.
  await expect(still).toHaveCSS('opacity', '0')
  await expect(page.locator('.loading-note')).toBeHidden()
  await expect(page.locator('.live-note')).toBeVisible()
  const box = await page.locator('.hero-planet').boundingBox()
  const clip = { x: box.x, y: box.y, width: Math.min(box.width, 1440 - box.x), height: Math.min(box.height, 1000 - box.y) }
  const png = await page.screenshot({ path: resolve(directory, `landing-${suffix}.png`), clip })
  const lit = await page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const context = new OffscreenCanvas(64, 64).getContext('2d')
    context.drawImage(bitmap, 0, 0, 64, 64)
    const data = context.getImageData(0, 0, 64, 64).data
    let lit = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 90) lit++
    return lit / (64 * 64)
  }, png.toString('base64'))
  assert.ok(lit > 0.1, `The landing page's planet is not drawn (${lit})`)
  // Dragging turns the planet toward its night side.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 420, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  assert.ok((await imageDifference(page, png, await page.screenshot({ clip }))) > 4, 'Dragging did not turn the planet')
  // Kept for the back button, the page holds no planet; coming back builds it again and it turns as before.
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await expect(page.locator('.hero canvas')).toHaveCount(0)
  await expect(page.locator('.hero.live')).toHaveCount(0)
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect(page.locator('.hero.live')).toBeVisible({ timeout: 180000 })
  await expect(page.locator('.hero canvas')).toHaveCount(1)
  await expect(still).toHaveCSS('opacity', '0')
  const back = await page.screenshot({ clip })
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 420, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  assert.ok((await imageDifference(page, back, await page.screenshot({ clip }))) > 4, 'After coming back the planet does not turn')
  // Pictures below the fold load as they are reached.
  await page.locator('footer').scrollIntoViewIfNeeded()
  const pictures = page.locator('.worlds img')
  assert.equal(await pictures.count(), 8)
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded()
    await expect.poll(() => picture.evaluate(image => image.complete && image.naturalWidth)).toBe(560)
  }
  // Every demo responds to the keyboard even when hover animations are disabled.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const demos = page.locator('.can li')
  await expect(demos).toHaveCount(6)
  for (const demo of await demos.all()) {
    await demo.scrollIntoViewIfNeeded()
    const canvas = demo.locator('canvas')
    await expect.poll(() => canvas.evaluate(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean))).toBe(true)
    const snapshot = () => canvas.evaluate(c => c.toDataURL())
    const before = await snapshot()
    const control = demo.locator('button,input')
    await control.press((await control.getAttribute('type')) === 'range' ? 'End' : 'Enter')
    await expect.poll(async () => (await snapshot()) !== before).toBe(true)
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.screenshot({ path: resolve(directory, `landing-page-${suffix}.png`), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The landing page is wider than a phone')
  await page.setViewportSize({ width: 1440, height: 1000 })
  // While the planet's code is on its way, a spinner says so.
  const slow = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  try {
    let release
    const held = new Promise(resolve => (release = resolve))
    await slow.route(/\/planet[^/]*\.(ts|js)(\?.*)?$/, async route => {
      await held
      await route.continue()
    })
    await slow.goto(`${origin}/`)
    const loading = slow.locator('.loading-note')
    await expect(loading).toBeVisible()
    await expect(slow.locator('.hero.live')).toHaveCount(0)
    await expect(loading.locator('.tip')).toHaveCSS('opacity', '0')
    await loading.hover()
    await expect(loading.locator('.tip')).toHaveCSS('opacity', '1')
    await expect(loading.locator('.tip')).toContainText('The live planet is loading')
    await slow.screenshot({ path: resolve(directory, `landing-loading-${suffix}.png`) })
    release()
    await expect(slow.locator('.hero.live')).toBeVisible({ timeout: 180000 })
    await expect(loading).toBeHidden()
  } finally {
    await slow.close()
  }
  // Without scripts the page keeps its text, pictures and links.
  const noScript = await browser.newContext({ javaScriptEnabled: false })
  try {
    const root = await noScript.newPage()
    await root.goto(`${origin}/`)
    await expect(root.locator('h1')).toBeVisible()
    await expect(root.locator('.doors').getByRole('link', { name: 'Build a planet' })).toBeVisible()
    await expect(root.locator('#copy')).toBeHidden()
    await expect(root.locator('.loading-note')).toBeHidden()
    assert.ok(await root.locator('.hero-planet img').evaluate(image => image.complete && image.naturalWidth === 800))
    assert.ok(
      await root
        .locator('.worlds img')
        .first()
        .evaluate(image => image.complete && image.naturalWidth > 100),
    )
  } finally {
    await noScript.close()
  }
}
export async function checkDocs(browser, origin, suffix) {
  await mkdir(directory, { recursive: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage(),
    errors = []
  watchPage(page, { errors })
  const rootResponse = await page.request.get(`${origin}/`)
  assert.equal(rootResponse.status(), 200, 'The site root serves an index document')
  await checkLanding(browser, page, origin, suffix)
  for (const name of ['index', 'scene', 'api-planetory', 'api-generator', 'api-worker']) {
    await page.goto(origin + urlFor(name))
    await ready(page)
    await expect(page.locator('header').getByRole('link', { name: 'Builder', exact: true })).toHaveAttribute(
      'href',
      /\/lab\/planet-viewer\.html$/,
    )
    await expect(page.locator('header').getByRole('link', { name: 'Lab', exact: true })).toHaveAttribute('href', /kind=continents/)
    await expect(page.locator('.VPSidebar').getByRole('link', { name: 'Save and load', exact: true })).toBeVisible()
    await expect(page.locator('.VPSidebar').getByText('Internals')).toHaveCount(0)
    if (name === 'index') {
      const image = page.locator('.vp-doc img')
      await expect(image).toBeVisible()
      assert.ok(await image.evaluate(image => image.complete && image.naturalWidth > 100))
      assert.ok(
        await page
          .locator('.vp-doc')
          .evaluate(main => main.querySelector('pre').compareDocumentPosition(main.querySelector('ul')) & Node.DOCUMENT_POSITION_FOLLOWING),
      )
    }
    if (name.startsWith('api-')) {
      await expect(page.locator('.VPDocAsideOutline')).toBeVisible()
    }
    for (const code of await page.locator('pre code').allTextContents())
      assert.ok(code.trim() && !/^\s*\n/.test(code), 'No empty first code line')
    await shot(page, `${name}-${suffix}`)
    if (name === 'scene') {
      await expect(page.locator('.pager-link.prev')).toBeVisible()
      await expect(page.locator('.pager-link.next')).toBeVisible()
      const text = await page.locator('pre code').first().textContent()
      await page.bringToFront()
      await page.locator('button.copy').first().click()
      await expect(page.locator('button.copy').first()).toHaveClass(/copied/)
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
    }
  }
  await page.locator('.VPNavBarSearch button').click()
  await page.locator('#localsearch-input').fill('canApply')
  await expect(page.locator('.VPLocalSearchBox .result').first()).toBeVisible()
  await shot(page, `search-${suffix}`)
  await page.keyboard.press('Escape')
  // Clicked, not fetched: the guide's router must let these leave the guide.
  await page.goto(origin + urlFor('scene'))
  await ready(page)
  await page.locator('.VPNavBarMenu').getByRole('link', { name: 'Builder', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute('data-wizard', 'open', { timeout: 60000 })
  await page.goto(origin + urlFor('examples'))
  await ready(page)
  await page.locator('.vp-doc').getByRole('link', { name: 'First planet', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Guide', exact: true })).toBeVisible()
  const sticky = []
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const name of ['index', 'api-planetory']) {
      await page.goto(origin + urlFor(name))
      await ready(page)
      for (const fraction of [0, 0.5, 1]) {
        await page.evaluate(fraction => scrollTo(0, fraction * document.documentElement.scrollHeight), fraction)
        await page.waitForTimeout(100)
        const box = await page.locator('.VPNavBar').boundingBox()
        assert.ok(box && box.y >= -1 && box.y + box.height <= 844, `Header escaped: ${JSON.stringify(box)}`)
        sticky.push({ name, width, fraction, box })
      }
    }
  }
  await page.goto(origin + urlFor('scene'))
  await ready(page)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.locator('.VPLocalNav button.menu').click()
  await expect(page.locator('.VPSidebar.open')).toBeVisible()
  await page.waitForFunction(() => document.querySelector('.VPSidebar.open').getBoundingClientRect().left >= 0)
  await shot(page, `phone-menu-${suffix}`)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${origin}/lab/docs/index.html?page=saving`)
  await expect(page.locator('.vp-doc h1')).toHaveText('Save and load worlds')
  for (const query of ['', '?kind=giant&seed=2']) {
    await page.goto(`${origin}/lab/planet-viewer.html${query}`)
    const link = page.locator(query.includes('kind=') ? 'body > header' : '.wz-actions').getByRole('link', { name: 'Docs', exact: true })
    await expect(link).toBeVisible({ timeout: 60000 })
    if (!query.includes('kind='))
      await page.locator('#wizard header').screenshot({ path: resolve(directory, `wizard-header-${suffix}.png`) })
    await link.click()
    await expect(page.locator('.vp-doc h1')).toHaveText('Put a planet in your project')
    await page.locator('.VPNavBar').screenshot({ path: resolve(directory, `docs-header-${suffix}.png`) })
  }
  assertNoErrors(errors)
  await writeFile(resolve(directory, `sticky-${suffix}.json`), JSON.stringify(sticky, null, 2))
  await context.close()
}
export async function crawlDocs(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [],
    links = new Set()
  watchPage(page, { errors })
  for (const name of pages()) {
    await page.goto(origin + urlFor(name))
    await ready(page)
    for (const { href, target } of await page
      .locator('a[href]')
      .evaluateAll(links => links.map(link => ({ href: link.href, target: link.target })))) {
      const url = new URL(href)
      if (url.origin !== origin) continue
      links.add(href)
      // The guide's router catches clicks on pages (no extension or .html) without a target and shows its 404 page.
      const isPage = !/\.\w+$/.test(url.pathname) || url.pathname.endsWith('.html')
      assert.ok(!isPage || url.pathname.startsWith('/docs/') || target, `${name} links outside the guide without a target: ${href}`)
    }
    await expect(page.locator('.vp-doc')).not.toBeEmpty()
  }
  for (const href of links) {
    const response = await page.request.get(href)
    assert.ok(response.ok(), `Broken internal link ${href}: ${response.status()}`)
  }
  // The actual article exists before any JavaScript runs.
  const noScript = await browser.newContext({ javaScriptEnabled: false })
  const ssr = await noScript.newPage()
  for (const name of pages()) {
    await ssr.goto(origin + urlFor(name))
    await expect(ssr.locator('.vp-doc h1')).toBeVisible()
  }
  assertNoErrors(errors)
  await writeFile(
    resolve(directory, 'crawl.json'),
    JSON.stringify({ pages: pages(), internalLinks: [...links], noScriptPages: pages().length }, null, 2),
  )
  await noScript.close()
  await page.close()
}
export async function navigationTimings(browser, origin) {
  const results = []
  for (const throttled of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage(),
      session = await context.newCDPSession(page)
    if (throttled) {
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: (1.6 * 1024 * 1024) / 8,
        uploadThroughput: (750 * 1024) / 8,
      })
    }
    await page.goto(origin + urlFor('index'))
    await ready(page)
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => {
      window.documentIdentity = 'same-document'
      window.documentTimeOrigin = performance.timeOrigin
    })
    let documents = 0
    page.on('request', request => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++
    })
    for (const [label, heading] of [
      ['Your scene', 'Put a planet in your scene'],
      ['Save and load', 'Save and load worlds'],
      ['Worlds', 'Describe a world'],
      ['planetory', 'planetory API'],
      ['Generate in Node', 'Generate without drawing'],
    ]) {
      const link = page.locator('.VPSidebar').getByRole('link', { name: label, exact: true })
      const timing = await link.evaluate(async (link, heading) => {
        const start = performance.now()
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            observer.disconnect()
            reject(new Error('Navigation paint timed out'))
          }, 60000)
          const observer = new MutationObserver(() => {
            if (
              document
                .querySelector('.vp-doc h1')
                ?.textContent.replace(/\u200b/g, '')
                .trim() === heading
            ) {
              observer.disconnect()
              clearTimeout(timeout)
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            }
          })
          observer.observe(document.body, { childList: true, subtree: true, characterData: true })
          link.click()
        })
        return {
          ms: performance.now() - start,
          identity: window.documentIdentity,
          sameOrigin: performance.timeOrigin === window.documentTimeOrigin,
        }
      }, heading)
      await expect(page.locator('.vp-doc h1')).toHaveText(heading)
      assert.equal(timing.identity, 'same-document')
      assert.ok(timing.sameOrigin)
      assert.equal(documents, 0)
      results.push({
        scenario: throttled ? 'Fast 3G + CPU 4x' : 'unthrottled',
        label,
        ms: +timing.ms.toFixed(1),
        documentRequests: documents,
      })
    }
    await context.close()
  }
  await writeFile(resolve(directory, 'navigation.json'), JSON.stringify(results, null, 2))
}
export async function firstPaints(browser, origin, suffix = 'static') {
  const boot = await browser.newPage()
  try {
    await boot.route('**/*', route =>
      ['stylesheet', 'script'].includes(route.request().resourceType()) ? route.abort() : route.continue(),
    )
    await boot.goto(origin + '/lab/planet-viewer.html')
    await expect(boot.locator('#boot .bar')).toHaveCSS('font-family', /system-ui/)
    await expect(boot.locator('html')).toHaveCSS('background-color', 'rgb(18, 18, 19)')
  } finally {
    await boot.close()
  }
  const targets = [
    ['landing', '/'],
    ['wizard', '/lab/planet-viewer.html'],
    ['editor', '/lab/planet-viewer.html?kind=continents&seed=7'],
    ...pages().map(name => ['docs-' + name.replaceAll('/', '-'), urlFor(name)]),
    ...['smallest', 'scene', 'customize', 'editing', 'quality', 'saving', 'blueprint', 'workers'].map(name => [
      'example-' + name,
      `/examples/${name}/index.html`,
    ]),
  ]
  const results = []
  for (const [name, path] of targets) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 760 } }),
      page = await context.newPage()
    const cdp = await context.newCDPSession(page),
      frames = []
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    await page.addInitScript(() => {
      window.paintSamples = []
      const sample = () => {
        const body = document.body
        if (body && body.innerText.trim()) {
          const html = getComputedStyle(document.documentElement)
          const font = getComputedStyle(body).fontFamily
          window.paintSamples.push({
            time: performance.timeOrigin + performance.now(),
            background: html.backgroundColor,
            font,
            textFonts: [...document.querySelectorAll('header,h1,p,button')]
              .filter(el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
              .slice(0, 20)
              .map(el => getComputedStyle(el).fontFamily),
          })
        }
        if (window.paintSamples.length < 60) requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    cdp.on('Page.screencastFrame', frame => {
      if (frames.length < 60) frames.push(frame)
      void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    await page.goto(origin + path, { waitUntil: 'commit' })
    await page.waitForFunction(() => window.paintSamples?.length >= 5, null, { timeout: 60000 })
    await page.waitForTimeout(250)
    const samples = await page.evaluate(() => window.paintSamples)
    for (const sample of samples) {
      assert.match(sample.font, /system-ui/, `${name} wrong font: ${sample.font}`)
      for (const font of sample.textFonts) assert.match(font, /system-ui|monospace/, `${name} text font: ${font}`)
      const rgb = sample.background.match(/\d+/g).map(Number)
      assert.ok(
        rgb.slice(0, 3).every(value => value < 60) && (rgb.length < 4 || rgb[3] > 0),
        `${name} light background: ${sample.background}`,
      )
    }
    const first = samples[0].time
    const painted = frames.filter(frame => frame.metadata.timestamp * 1000 >= first).slice(0, 5)
    assert.ok(painted.length, `${name}: no painted frames captured`)
    await mkdir(resolve(directory, 'first-paint', suffix, name), { recursive: true })
    for (const [index, frame] of painted.entries())
      await writeFile(resolve(directory, 'first-paint', suffix, name, `${index}.png`), Buffer.from(frame.data, 'base64'))
    results.push({ name, path, cpu: 6, cacheDisabled: true, frames: painted.length, samples })
    await cdp.send('Page.stopScreencast')
    await context.close()
  }
  await writeFile(resolve(directory, `first-paint-${suffix}.json`), JSON.stringify(results, null, 2))
}
