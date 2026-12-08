import assert from 'node:assert/strict'
import { assertNoErrors, imageDifference, watchPage } from './review.mjs'

/** Test the public host path as well as comparison against a newly built planet. */
export async function run({ browser, origin, artifacts }) {
  const context = await browser.newContext({ viewport: { width: 300, height: 300 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors = watchPage(page)
  try {
    await page.route('**/land-recolour-review', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
    await page.goto(origin + '/land-recolour-review')
    for (const [kind, seed] of [
      ['continents', 3],
      ['desert', 5],
      ['ice', 8],
      ['islands', 4],
    ]) {
      const host = await page.evaluate(
        async ([kind, seed]) => {
          const { setup, checkHost } = await import('/tests/planetLandRecolourPage.mjs')
          const fixture = setup(kind, seed)
          globalThis.fixture = fixture
          const { live, world, next, make } = fixture
          await live.ready
          if (!live.canApply(next) || live.canApply({ ...next, seed: seed + 1 })) throw new Error('Invalid canApply result')
          const { pixels, ...host } = checkHost(fixture)
          live.apply(world)
          fixture.fresh = make(next)
          await fixture.fresh.ready
          const baked = fixture.fresh.planet.material.uniforms.uBiomes.value
          const raw = baked.image.data
          let alphaErrors = 0,
            worstRGB = 0
          for (let i = 0; i < raw.length; i++) {
            if (i % 4 === 3) alphaErrors += Number(raw[i] !== pixels[i])
            else worstRGB = Math.max(worstRGB, Math.abs(raw[i] - pixels[i]))
          }
          return { ...host, alphaErrors, worstRGB }
        },
        [kind, seed],
      )
      assert.equal(host.recoloured, true, 'host renderer runs the recolour pass')
      assert.deepEqual(host.after, host.before, 'host target, viewport and scissor survive the pass')
      assert.equal(host.alphaErrors, 0, 'GPU readback preserves the baked alpha of every texel')
      assert.ok(host.worstRGB <= 1, `GPU readback differs by ${host.worstRGB} RGB bytes`)
      const capture = async (side, night) => {
        await page.evaluate(
          ([side, night]) => {
            const fixture = globalThis.fixture
            fixture.draw(fixture[side], night)
          },
          [side, night],
        )
        return page.locator('canvas').screenshot()
      }
      const original = await capture('live', false)
      await page.evaluate(() => {
        const { live, next } = globalThis.fixture
        live.apply(next)
      })
      const differences = []
      for (const night of [false, true]) {
        const live = await capture('live', night)
        const fresh = await capture('fresh', night)
        const difference = await imageDifference(page, live, fresh)
        differences.push(difference)
        assert.ok(difference < 0.25, `${kind} ${night ? 'night' : 'day'}: ${difference}`)
        if (!night) assert.ok((await imageDifference(page, original, live)) > 0.25, 'land edit is visible')
      }
      await page.evaluate(() => {
        const { live, world } = globalThis.fixture
        live.apply(world)
      })
      assert.equal(await imageDifference(page, original, await capture('live', false)), 0, 'return to baked palette')
      if (kind === 'continents') {
        await page.evaluate(async () => {
          const fixture = globalThis.fixture
          const { make, world, next } = fixture
          fixture.early = make(world)
          fixture.early.apply(next)
          await fixture.early.ready
        })
        assert.ok((await imageDifference(page, await capture('early', false), await capture('fresh', false))) < 0.25)
        await page.evaluate(async () => {
          await globalThis.fixture.early.dispose()
          const { checkRebuild, restoreDuringEdit } = await import('/tests/planetLandRecolourPage.mjs')
          await checkRebuild(globalThis.fixture)
          globalThis.fixture.live.apply(globalThis.fixture.world)
          await restoreDuringEdit(globalThis.fixture)
        })
        assert.ok((await imageDifference(page, await capture('live', false), await capture('fresh', false))) < 0.25)
      }
      artifacts.summary({ kind, day: differences[0], night: differences[1], maxBiomeByteDifference: host.worstRGB })
      await page.evaluate(async () => {
        const { live, fresh, renderer } = globalThis.fixture
        await Promise.all([live.dispose(), fresh.dispose()])
        renderer.dispose()
        renderer.domElement.remove()
      })
    }
    assertNoErrors(errors)
  } finally {
    await context.close()
  }
}
