import { test, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { marked } from 'marked'
import { publicApi, renderReference } from '../scripts/reference.mjs'
import { markdownFiles, syncSnippets } from '../scripts/docs.mjs'
import { generate } from '../examples/node/generate.mjs'
import { preparationKey } from '../examples/editing/changes.js'
import { newWorld, NUMBER_FIELDS, COLOR_FIELDS, worldFromParams, worldToParams, parseWorld } from 'planetory'

test('all public exports, including types and star exports, have exact reference entries and signatures', () => {
  const descriptions = JSON.parse(readFileSync('scripts/api-descriptions.json', 'utf8'))
  for (const [entry, exports] of Object.entries(publicApi()) as [string, { name: string; description: string }[]][]) {
    const text = readFileSync(`docs/api-${entry}.md`, 'utf8')
    const headings = marked
      .lexer(text)
      .filter(t => t.type === 'heading' && t.depth === 2)
      .map(t => t.text)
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
    marked.walkTokens(marked.lexer(text), token => {
      if (token.type !== 'link' && token.type !== 'image') return
      if (/^(https?:|mailto:|#)/.test(token.href)) return
      const path = decodeURIComponent(token.href.split(/[?#]/)[0])
      expect(existsSync(resolve(dirname(file), path)), `${file}: ${token.href}`).toBe(true)
    })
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

test('the editing example separates all applicable live controls from preparation changes', () => {
  for (const kind of ['continents', 'giant'] as const) {
    const world = newWorld(kind, 7)
    for (const field of NUMBER_FIELDS) {
      if (field.applies !== 'any' && field.applies !== (kind === 'giant' ? 'gas' : 'solid')) continue
      expect(preparationKey({ ...world, [field.key]: field.min }) === preparationKey(world), field.key).toBe(field.live)
    }
    for (const field of COLOR_FIELDS) {
      if (field.applies !== 'any' && field.applies !== (kind === 'giant' ? 'gas' : 'solid')) continue
      expect(preparationKey({ ...world, colors: { [field.key]: '#123456' } }) === preparationKey(world), field.key).toBe(field.live)
    }
    expect(preparationKey({ ...world, seed: 8 })).not.toBe(preparationKey(world))
  }
  const rings = [{ inner: 1.5, outer: 2, opacity: 0.6, color: '#ffffff' }]
  expect(preparationKey({ ...newWorld('giant'), rings })).toBe(preparationKey(newWorld('giant')))
  expect(worldFromParams(worldToParams(parseWorld({ ...newWorld('giant'), rings })))).toEqual(parseWorld({ ...newWorld('giant'), rings }))
})
