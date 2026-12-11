// A host may move, scale, light and view a system as it likes: draw one each way and compare.
//   node tests/hosting.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright/test'
import { staticServer } from '../scripts/site.mjs'

const directory = '.artifacts/hosting'
await mkdir(directory, { recursive: true })
const imports = {
  three: '/node_modules/three/build/three.module.js',
  'three/addons/': '/node_modules/three/examples/jsm/',
  planetory: '/dist/index.js',
}
await writeFile(
  `${directory}/index.html`,
  `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;background:#020203}canvas{display:block}</style>
<script type="importmap">${JSON.stringify({ imports })}</script><body><script type="module" src="/tests/hosting.js"></script>`,
)
const server = await staticServer('.')
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  await page.goto(`${server.origin}/${directory}/index.html`)
  await page.waitForFunction(() => document.body.dataset.report, null, { timeout: 180000 })
  const report = JSON.parse(await page.evaluate(() => document.body.dataset.report))
  await page.locator('canvas').screenshot({ path: `${directory}/last.png` })
  console.log(report)
  assert.equal(report.error, undefined)
  assert.deepEqual(errors, [])
  for (const [kind, counts] of Object.entries(report.arrival)) {
    assert.ok(counts.first <= counts.max, `${kind} arrival baked more than an ordinary frame: ${JSON.stringify(counts)}`)
    // Weather steps: one cube pass on solid worlds; on gas giants one compose and one resolve every 12.5 s.
    assert.ok(
      counts.max - counts.min <= (kind === 'continents' ? 1 : 2),
      `${kind} simulation exceeded its per-draw budget: ${JSON.stringify(counts)}`,
    )
  }
  assert.ok(report.hostPose.max <= 2, `host quaternion/plane changed the default picture (${report.hostPose.max})`)
  assert.ok(report.turned.mean > 0.1, 'host orientation did not turn the visible surface')
  assert.ok(report.orbitalPlane.mean > 0.1, 'independent orbital plane did not change the picture')
  assert.ok(report.hiddenShadows, 'hidden companions still cast shadows')
  assert.ok(report.gasSeam < 3, `gas longitude wrap changed when shifted one pixel (${report.gasSeam})`)
  assert.ok(report.shadowContrast > 0.1, 'ring shadow missing from the test view')
  assert.ok(report.shadowAlias < report.shadowContrast * 0.05, 'unresolved ringlets alias in the shadow')
  assert.ok(report.emitters > 0, 'public emitter layer selected no objects')
  assert.equal(report.hostLayers.max, 0, 'additional host occluder layers changed ordinary rendering')
  assert.ok(report.hostWarm, 'host target warming did not upload textures or stabilize programs')
  assert.ok(report.fallbackLit, 'stock-material fallback did not draw')
  assert.ok(report.lit > 0.03, 'the reference picture shows a planet')
  // Moving the system, or scaling it with the camera, gives the same picture: shadows, moons and rings follow.
  assert.ok(report.moved.max <= 4, `moving the system changed the picture (max ${report.moved.max})`)
  assert.ok(report.scaled.max <= 12 && report.scaled.mean < 0.05, `scaling the system changed the picture (max ${report.scaled.max})`)
  assert.equal(report.hostLights.max, 0, 'the host scene lights, or fog, changed the planet')
  assert.ok(report.barShown && report.barHidden, 'a host object through the planet shows beside it and hides behind it')
  assert.ok(report.logDepth.mean < 0.2, `a logarithmic depth buffer changed the picture (mean ${report.logDepth.mean})`)
  assert.ok(report.noToneMapping.max <= 2, `the renderer's tone mapping setting changed the picture (max ${report.noToneMapping.max})`)
  assert.ok(report.postProcessing.mean < 0.5, `a post-processing chain changed the picture (mean ${report.postProcessing.mean})`)
  assert.equal(report.sceneStars, 0, 'stars were drawn into the host scene')
  assert.ok(report.stars >= 3, `the system's own draw shows stars behind a perspective camera (${report.stars})`)
  assert.ok(report.air > 60, `air glows beside the limb from close by (${report.air})`)
  assert.ok(report.space < 16, `space beyond the air is dark (${report.space})`)
  assert.ok(report.ground > 30, `the surface is lit (${report.ground})`)
  assert.ok(report.terrain.matches > 100 && report.terrain.reversed < report.terrain.matches * 0.01, 'north slope disagrees with height')
  assert.ok(report.terrain.jump <= 1, 'fading in a detail band changed the contrast of the coarser terrain')
  console.log('hosting: a system draws the same moved, scaled, under host lights, with any tone mapping, depth buffer and post-processing')
} finally {
  await browser.close()
  await server.close()
}
