import assert from 'node:assert/strict'
import { createMarkdownRenderer } from 'vitepress'
import { mkdtemp, copyFile, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright/test'
import { assertPlanet, staticServer } from './docs-browser.mjs'
import { watchPage, assertNoErrors } from './review.mjs'
const exec = promisify(execFile)
const project = await mkdtemp(join(tmpdir(), 'planetory-getting-started-'))
const artifacts = resolve('.artifacts/docs')
await mkdir(artifacts, { recursive: true })
const transcript = []
async function command(cwd, args) {
  transcript.push(`$ npm ${args.join(' ')}`)
  const result = await exec('npm', args, {
    cwd,
    env: { ...process.env, npm_config_cache: join(project, '.npm-cache') },
    maxBuffer: 8 * 1024 * 1024,
  })
  transcript.push(result.stdout, result.stderr)
  return result.stdout
}
let server, browser, plain, cdn
try {
  const packed = JSON.parse(await command(process.cwd(), ['pack', '--json', '--ignore-scripts']))[0]
  const guide = await readFile('docs/index.md', 'utf8')
  const markdown = await createMarkdownRenderer(process.cwd())
  const instructions = markdown
    .parse(guide, {})
    .find(token => token.type === 'fence' && token.info === 'sh')
    .content.trim()
    .split('\n')
  // mkdtemp supplies the empty directory; run every command from the page, then add Vite as the dev server.
  await command(project, ['init', '-y'])
  for (const instruction of [...instructions, 'npm install --save-dev vite']) {
    const [executable, ...args] = instruction.split(/\s+/)
    assert.equal(executable, 'npm')
    await command(
      project,
      args.map(arg => (arg === 'planetory' ? resolve(packed.filename) : arg)),
    )
  }
  await copyFile('examples/smallest/standalone.html', join(project, 'index.html'))
  await copyFile('examples/smallest/main.js', join(project, 'main.js'))
  await copyFile('examples/smallest/renderer.js', join(project, 'renderer.js'))
  const { createServer } = await import(pathToFileURL(join(project, 'node_modules/vite/dist/node/index.js')))
  server = await createServer({ root: project, server: { host: '127.0.0.1', port: 0, open: false } })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } }),
    errors = []
  watchPage(page, { errors })
  // The documented pages have no status element. Wait for actual rendered pixels, not a fixture flag.
  async function draws(address, name) {
    await page.goto(address)
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        await assertPlanet(page, join(artifacts, `${name}.png`))
        return
      } catch {
        await page.waitForTimeout(1000)
      }
    }
    throw new Error(`Tarball install never drew a planet: ${name}`)
  }
  // Vite with no configuration, then no bundler at all: a plain file server and the import map.
  await draws(`http://127.0.0.1:${server.httpServer.address().port}/`, 'getting-started-install')
  // The import map loads from jsDelivr. Pin the published version, and serve the installed packages from another origin in its place.
  const map = await readFile('examples/smallest/importmap.html', 'utf8')
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  assert.ok(map.includes(`/npm/planetory@${version}/`), `the import map must load planetory@${version}`)
  plain = await staticServer(project)
  cdn = await staticServer(join(project, 'node_modules'))
  await writeFile(join(project, 'importmap.html'), map.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/([^@/]+)@[^/]+\//g, `${cdn.origin}/$1/`))
  await draws(`${plain.origin}/importmap.html`, 'getting-started-importmap')
  assertNoErrors(errors)
  transcript.push(
    `PASS: Chrome ${browser.version()} drew a nonblank planet with Vite and with a cross-origin import map, without page errors.`,
    `Project: ${project}`,
  )
  console.log(transcript.slice(-2).join('\n'))
  await writeFile(
    join(artifacts, 'install.json'),
    JSON.stringify({ passed: true, project, tarball: packed.filename, browser: browser.version() }, null, 2),
  )
} finally {
  await writeFile(join(artifacts, 'install-transcript.txt'), transcript.join('\n'))
  await browser?.close()
  await server?.close()
  await plain?.close()
  await cdn?.close()
}
