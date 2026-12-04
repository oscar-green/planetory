// Draw the same planets with several three.js releases and compare each with the installed one.
//   node tests/compatibility.mjs           the oldest supported release and the newest published
//   node tests/compatibility.mjs --all     every minor release in between as well
//   node tests/compatibility.mjs 0.170.0   named releases
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright/test'
import { staticServer } from '../scripts/site.mjs'

const exec = promisify(execFile)
const registry = 'https://registry.npmjs.org/three'
const installed = JSON.parse(await readFile('node_modules/three/package.json', 'utf8')).version
const range = JSON.parse(await readFile('package.json', 'utf8')).peerDependencies.three
const floor = /^>=(0\.\d+\.\d+)$/.exec(range)?.[1]
assert.ok(floor, `The three.js peer range must be ">=0.x.y" (got ${range})`)
const minor = version => Number(version.split('.')[1])

const named = process.argv.slice(2).filter(argument => /^\d/.test(argument))
const latest = (await (await fetch(`${registry}/latest`)).json()).version
const versions = named.length
  ? named
  : process.argv.includes('--all')
    ? [...Array.from({ length: minor(installed) - minor(floor) }, (_, index) => `0.${minor(floor) + index}.0`), latest]
    : [floor, latest]

/** The release's module build, downloaded once into .artifacts/three. */
async function build(version) {
  if (version === installed) return '/node_modules/three/build/three.module.js'
  const directory = `.artifacts/three/${version}`
  if (!existsSync(`${directory}/build/three.module.js`)) {
    await mkdir(directory, { recursive: true })
    const response = await fetch(`${registry}/-/three-${version}.tgz`)
    assert.ok(response.ok, `three ${version} is not published`)
    await writeFile(`${directory}.tgz`, Buffer.from(await response.arrayBuffer()))
    // Releases before 0.171 have no three.core.js; --wildcards-free matching keeps tar portable.
    const files = (await exec('tar', ['-tzf', `${directory}.tgz`])).stdout.split('\n')
    const wanted = files.filter(file => /^package\/build\/three\.(module|core)\.js$/.test(file))
    await exec('tar', ['-xzf', `${directory}.tgz`, '-C', directory, '--strip-components=1', ...wanted])
    await rm(`${directory}.tgz`)
  }
  return `/${directory}/build/three.module.js`
}

const scenes = ['continents', 'giant'].flatMap(kind => ['compositor', 'scene'].map(path => ({ kind, path })))
const difference = (page, a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const pixels = async source => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob())
        const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
        context.drawImage(image, 0, 0)
        return context.getImageData(0, 0, image.width, image.height).data
      }
      const [left, right] = await Promise.all([pixels(a), pixels(b)])
      let total = 0,
        max = 0,
        lit = 0
      for (let i = 0; i < left.length; i++) {
        const delta = Math.abs(left[i] - right[i])
        total += delta
        max = Math.max(max, delta)
        if (i % 4 === 0 && right[i] + right[i + 1] + right[i + 2] > 45) lit++
      }
      return { mean: total / left.length, max, lit: lit / (left.length / 4) }
    },
    [a, b],
  )

const server = await staticServer('.')
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const baseline = {},
  failures = []
try {
  for (const version of [installed, ...versions.filter(version => version !== installed)]) {
    const directory = `.artifacts/compatibility/${version}`
    await mkdir(directory, { recursive: true })
    const imports = { three: await build(version), planetory: '/dist/index.js' }
    await writeFile(
      `${directory}/index.html`,
      `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;background:#020203}canvas{display:block}</style>
<script type="importmap">${JSON.stringify({ imports })}</script><body><script type="module" src="/tests/compatibility.js"></script>`,
    )
    const results = []
    for (const { kind, path } of scenes) {
      const name = `${kind}-${path}`
      const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      page.on('console', message => message.type() === 'error' && errors.push(message.text()))
      await page.goto(`${server.origin}/${directory}/index.html?kind=${kind}&path=${path}`)
      await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 180000 })
      const thrown = await page.evaluate(() => document.body.dataset.error)
      if (thrown) errors.push(thrown)
      let problem = errors[0]?.split('\n')[0]
      if (!problem) {
        const still = (await page.locator('canvas').screenshot({ path: `${directory}/${name}.png` })).toString('base64')
        if (version === installed) baseline[name] = still
        const { mean, max, lit } = await difference(page, baseline[name], still)
        results.push(`${name} mean ${mean.toFixed(2)} max ${max}`)
        // Releases differ by a few channel steps in tone mapping and blending. A missing or relit planet differs by far more.
        if (lit < 0.08) problem = 'blank picture'
        else if (mean > 2.5 || max > 24) problem = `differs from ${installed}: mean ${mean.toFixed(2)}, max ${max}`
      }
      if (problem) failures.push(`three ${version}, ${name}: ${problem}`)
      await page.close()
    }
    console.log(
      `three ${version}: ${failures.some(failure => failure.startsWith(`three ${version},`)) ? 'FAILED' : 'ok'}  ${results.join(' | ')}`,
    )
  }
} finally {
  await browser.close()
  await server.close()
}
await writeFile('.artifacts/compatibility/result.json', JSON.stringify({ installed, range, versions, failures }, null, 2))
assert.deepEqual(failures, [], `Supported range ${range} does not hold`)
console.log(`three.js ${range}: ${versions.length} release(s) match ${installed}.`)
