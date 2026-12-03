import assert from 'node:assert/strict'
import { createMarkdownRenderer } from 'vitepress'
import { mkdtemp, copyFile, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright/test'
import { assertPlanet } from './docs-browser.mjs'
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
let server, browser
try {
  const packed = JSON.parse(await command(process.cwd(), ['pack', '--json', '--ignore-scripts']))[0]
  const guide = await readFile('docs/getting-started.md', 'utf8')
  const markdown = await createMarkdownRenderer(process.cwd())
  const instructions = markdown
    .parse(guide, {})
    .find(token => token.type === 'fence' && token.info === 'sh')
    .content.trim()
    .split('\n')
  // mkdtemp supplies the empty directory; run every npm command from the page.
  assert.deepEqual(instructions.slice(0, 2), ['mkdir my-planet', 'cd my-planet'])
  for (const instruction of instructions.slice(2)) {
    const [executable, ...args] = instruction.split(/\s+/)
    assert.equal(executable, 'npm')
    await command(
      project,
      args.map(arg => (arg === 'planetory' ? resolve(packed.filename) : arg)),
    )
  }
  await copyFile('examples/vite.config.js', join(project, 'vite.config.mjs'))
  await copyFile('examples/smallest/standalone.html', join(project, 'index.html'))
  await copyFile('examples/smallest/main.js', join(project, 'main.js'))
  const { createServer } = await import(pathToFileURL(join(project, 'node_modules/vite/dist/node/index.js')))
  server = await createServer({ root: project, server: { host: '127.0.0.1', port: 0, open: false } })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } }),
    errors = []
  watchPage(page, { errors })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?mute=1`)
  // standalone.html has no status element. Wait for actual rendered pixels, not a fixture flag.
  let drawn = false
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      await assertPlanet(page, join(artifacts, 'getting-started-install.png'))
      drawn = true
      break
    } catch {
      await page.waitForTimeout(1000)
    }
  }
  if (!drawn) throw new Error('Tarball install never drew a planet')
  assertNoErrors(errors)
  transcript.push(`PASS: Chrome ${browser.version()} drew a nonblank planet without page errors.`, `Project: ${project}`)
  console.log(transcript.slice(-2).join('\n'))
  await writeFile(
    join(artifacts, 'install.json'),
    JSON.stringify({ passed: true, project, tarball: packed.filename, browser: browser.version() }, null, 2),
  )
} finally {
  await writeFile(join(artifacts, 'install-transcript.txt'), transcript.join('\n'))
  await browser?.close()
  await server?.close()
}
