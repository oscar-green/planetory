import ts from 'typescript'
import { test, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createMarkdownRenderer } from 'vitepress'
const markdown = await createMarkdownRenderer(process.cwd())
import { publicApi, renderReference } from '../scripts/reference.mjs'
import { markdownFiles, syncSnippets } from '../scripts/docs.mjs'
import { lifecycle } from '../examples/node/lifecycle.mjs'
import { generate } from '../examples/node/generate.mjs'

test('all public exports, including types and star exports, have exact reference entries and signatures', () => {
  const descriptions = JSON.parse(readFileSync('scripts/api-descriptions.json', 'utf8'))
  for (const [entry, exports] of Object.entries(publicApi()) as [string, { name: string; description: string }[]][]) {
    const text = readFileSync(`docs/api-${entry}.md`, 'utf8')
    const tokens = markdown.parse(text.split('<!-- public-exports -->')[1], {})
    const headings = tokens.flatMap((token, index) =>
      token.type === 'heading_open' && token.tag === 'h2' ? [tokens[index + 1].content] : [],
    )
    expect(headings).toEqual(exports.map(e => e.name))
    for (const symbol of exports) expect(descriptions[`${entry}:${symbol.name}`] ?? symbol.description).toBeTruthy()
    expect(text).toBe(renderReference(entry, exports, descriptions))
  }
})

test('guide snippets are the runnable examples, and local Markdown links resolve', () => {
  let snippets = 0
  for (const file of [...markdownFiles(), 'README.md']) {
    const text = readFileSync(file, 'utf8')
    snippets += [...text.matchAll(/<!-- example:/g)].length
    expect(text, file).toBe(syncSnippets(text))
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
  expect(snippets).toBeGreaterThan(15)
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

test('generator lifecycle example changes identity and round-trips its saved definition', () => {
  const result = lifecycle()
  expect(result.body.seed).toBe(42)
  expect(result.edited.seed).toBe(43)
  expect(result.loaded).toEqual(result.edited)
  expect(result.field.pixels.length).toBeGreaterThan(0)
})
