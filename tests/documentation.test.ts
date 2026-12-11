import ts from 'typescript'
import { test, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createMarkdownRenderer } from 'vitepress'
const markdown = await createMarkdownRenderer(process.cwd())
import { publicApi, renderReference } from '../scripts/reference.mjs'
import { markdownFiles, syncDocs } from '../scripts/docs.mjs'
import { releaseNotes } from '../scripts/releaseNotes.mjs'
import { generate } from '../examples/node/generate.mjs'

test('all public exports, including types and star exports, have exact reference entries and signatures', () => {
  for (const [entry, exports] of Object.entries(publicApi()) as [string, { name: string; description: string }[]][]) {
    const text = readFileSync(`docs/api-${entry}.md`, 'utf8')
    const tokens = markdown.parse(text.split('<!-- public-exports -->')[1], {})
    const headings = tokens.flatMap((token, index) =>
      token.type === 'heading_open' && token.tag === 'h2' ? [tokens[index + 1].content] : [],
    )
    expect(headings).toEqual(exports.map(e => e.name))
    for (const symbol of exports) expect(symbol.description, `${entry}:${symbol.name} needs a doc comment`).toBeTruthy()
    expect(text).toBe(renderReference(entry, exports))
  }
})

test('guide snippets and tables are generated from the examples and the package, and local Markdown links resolve', () => {
  let snippets = 0
  for (const file of [...markdownFiles(), ...markdownFiles('internals'), 'README.md', 'CONTRIBUTING.md']) {
    const text = readFileSync(file, 'utf8')
    snippets += [...text.matchAll(/<!-- example:/g)].length
    expect(text, file).toBe(syncDocs(text))
    const tokens = markdown.parse(text, {})
    for (const token of tokens.flatMap(token => [token, ...(token.children ?? [])])) {
      if (token.type === 'fence' && token.info === 'js') {
        const source = ts.createSourceFile('example.js', token.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
        expect((source as typeof source & { parseDiagnostics: unknown[] }).parseDiagnostics, `${file}: invalid JavaScript snippet`).toEqual(
          [],
        )
      }
      const href = token.type === 'link_open' ? token.attrGet('href') : token.type === 'image' ? token.attrGet('src') : null
      if (!href || /^(https?:|mailto:|#)/.test(href)) continue
      const path = decodeURIComponent(href.split(/[?#]/)[0])
      expect(existsSync(resolve(dirname(file), path)), `${file}: ${href}`).toBe(true)
    }
  }
  expect(snippets).toBeGreaterThan(10)
})

test('README pictures are files in this repository, the changelog covers the package version, and the starter installs it', () => {
  const raw = 'https://raw.githubusercontent.com/oscar-green/planetory/main/'
  const pictures = [...readFileSync('README.md', 'utf8').matchAll(/https:\/\/[^\s"')]+\.(?:webp|png|jpg|gif)/g)].map(match => match[0])
  expect(pictures.length).toBeGreaterThan(4)
  // Build output names change with every edit; an address on GitHub holds for as long as the file does.
  for (const picture of pictures) {
    expect(picture.startsWith(raw), picture).toBe(true)
    expect(existsSync(picture.slice(raw.length)), picture).toBe(true)
  }
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(releaseNotes(version), `CHANGELOG.md needs a section for ${version}`).toBeTruthy()
  // A caret range on 0.x accepts patch releases only: a new minor needs the starter moved along.
  const wanted = JSON.parse(readFileSync('starter/package.json', 'utf8')).dependencies.planetory
  expect(wanted.startsWith(`^${version.split('.').slice(0, 2).join('.')}.`), `starter wants ${wanted}`).toBe(true)
})

test('Node generation example returns reproducible packed geography and a different seed changes it', () => {
  const a = generate(42),
    b = generate(42),
    c = generate(43)
  expect(a.field.width).toBe(1024)
  expect(a.field.height).toBe(512)
  expect(a.field.pixels.length).toBe(1024 * 512 * 4)
  expect(a.height).toBeGreaterThanOrEqual(0)
  expect(a.height).toBeLessThanOrEqual(1)
  expect(a.field.pixels).toEqual(b.field.pixels)
  expect(a.field.pixels).not.toEqual(c.field.pixels)
})
