import { marked } from 'marked'
import './style.css'
const documents = import.meta.glob('../../docs/**/*.md', { query: '?raw', import: 'default', eager: true })
const sources = import.meta.glob(['../../examples/**/*.{js,mjs,html,css}', '../../src/**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const assets = import.meta.glob('../../docs/**/*.json', { query: '?url', import: 'default', eager: true })
const pages = [
  ['index', 'Start here'],
  ['getting-started', 'First planet'],
  ['scene', 'Your scene'],
  ['customize', 'Kinds and companions'],
  ['editing', 'Live changes'],
  ['quality', 'Quality'],
  ['saving', 'Save and load'],
  ['generator', 'Generate in Node'],
  ['blueprint', 'Blueprint layers'],
  ['workers', 'Bundlers and workers'],
  ['troubleshooting', 'Troubleshooting'],
  ['api-planetory', 'API: planetory'],
  ['api-generator', 'API: generator'],
  ['api-parts', 'API: parts (advanced)'],
  ['world-format', 'World format'],
  ['internals/renderer', 'Renderer contract'],
  ['internals/wizard', 'Wizard contract'],
  ['internals/documentation', 'Maintain these docs'],
]
const query = new URLSearchParams(location.search)
const selected = query.get('page') ?? 'index'
const content = document.querySelector('#content')
for (const [id, title] of pages) {
  const link = document.createElement('a')
  link.href = `?mute=1&page=${id}`
  link.textContent = title
  if (id === selected) link.setAttribute('aria-current', 'page')
  document.querySelector('#sidebar').append(link)
}
const source = query.get('source')
if (source && sources[`../../${source}`]) {
  const title = document.createElement('h1')
  title.textContent = source
  const pre = document.createElement('pre'),
    code = document.createElement('code')
  code.textContent = sources[`../../${source}`]
  pre.append(code)
  content.append(title, pre)
} else {
  const markdown = documents[`../../docs/${selected}.md`]
  // Only checked-in documentation is rendered. Never render remote or user-provided HTML here.
  content.innerHTML = marked.parse(markdown ?? '# Page not found\n\nChoose a page from the sidebar.')
  for (const link of content.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')
    if (/^(https?:|mailto:|#)/.test(href)) continue
    const resolved = new URL(href, `https://docs.invalid/docs/${selected}.md`)
    if (resolved.pathname.endsWith('.md')) {
      link.href = `?mute=1&page=${resolved.pathname.replace(/^\/docs\//, '').replace(/\.md$/, '')}${resolved.hash}`
    } else if (assets[`../..${resolved.pathname}`]) {
      link.href = assets[`../..${resolved.pathname}`]
    } else if (!resolved.pathname.endsWith('.html') && sources[`../..${resolved.pathname}`]) {
      link.href = `?mute=1&source=${resolved.pathname.slice(1)}`
    } else {
      link.href = resolved.pathname + resolved.search + resolved.hash
    }
  }
}
for (const heading of content.querySelectorAll('h2,h3')) heading.id = heading.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-')
for (const pre of content.querySelectorAll('pre')) {
  const button = document.createElement('button')
  button.className = 'copy'
  button.textContent = 'Copy'
  button.setAttribute('aria-label', 'Copy code')
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pre.querySelector('code').textContent)
      button.textContent = 'Copied'
    } catch {
      button.textContent = 'Select code to copy'
    }
  }
  pre.append(button)
}
const menu = document.querySelector('#menu')
menu.onclick = () => {
  const open = menu.getAttribute('aria-expanded') !== 'true'
  menu.setAttribute('aria-expanded', String(open))
  document.body.classList.toggle('menu-open', open)
}
document.title = `${content.querySelector('h1')?.textContent ?? 'Docs'} · Planetory`
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
