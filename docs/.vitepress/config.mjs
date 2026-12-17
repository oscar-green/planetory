import { defineConfig } from 'vitepress'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const items = pairs => pairs.map(([text, path]) => ({ text, link: path }))
// Sidebar icons, drawn like the lab's own set: 20-unit grid, 1.6 stroke, round joins.
const ICONS = {
  '/': 'M5 17.5V3M5 3.5h10.5l-2.2 3.5l2.2 3.5H5',
  '/scene': 'M10 2.5l6.5 3.75v7.5L10 17.5l-6.5-3.75v-7.5zM3.5 6.25L10 10l6.5-3.75M10 10v7.5',
  '/customize':
    'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15M2.5 10h15M10 2.5c2.2 2.2 3 4.7 3 7.5s-.8 5.3-3 7.5M10 2.5c-2.2 2.2-3 4.7-3 7.5s.8 5.3 3 7.5',
  '/editing': 'M5 3v14M10 3v14M15 3v14M3.4 7h3.2M8.4 12.5h3.2M13.4 9h3.2',
  '/saving': 'M10 3v9.5M6 8.5l4 4l4-4M3.5 15v2h13v-2',
  '/quality': 'M3 14.5a7 7 0 1 1 14 0M10 14.5l3.5-4.5M5.2 9.6l1 .7M10 6.5v1.2M14.8 9.6l-1 .7',
  '/blueprint': 'M3 5l4.5-1.5l5 1.5l4.5-1.5v12l-4.5 1.5l-5-1.5L3 16.5zM7.5 3.5v12M12.5 5v12',
  '/generator': 'M3 4h14v12H3zM6 8l2.5 2L6 12M10.5 12.5h3.5',
  '/workers': 'M10 3l7 3.5l-7 3.5l-7-3.5zM3 10l7 3.5l7-3.5M3 13.5l7 3.5l7-3.5',
  '/troubleshooting':
    'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15M10 6.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M4.7 4.7l2.8 2.8M12.5 12.5l2.8 2.8M15.3 4.7l-2.8 2.8M7.5 12.5l-2.8 2.8',
  '/examples': 'M7 5l-4.5 5L7 15M13 5l4.5 5L13 15M11.2 3.5l-2.4 13',
  '/license': 'M10 3v14M6.5 17h7M4 5.5h12M4 5.5l-2.2 5.5a2.4 2.4 0 0 0 4.4 0zM16 5.5l-2.2 5.5a2.4 2.4 0 0 0 4.4 0z',
  '/api-planetory':
    'M7.5 3.5c-1.5 0-2 .7-2 2v2.2c0 1-.6 1.8-1.8 2.3c1.2.5 1.8 1.3 1.8 2.3v2.2c0 1.3.5 2 2 2M12.5 3.5c1.5 0 2 .7 2 2v2.2c0 1 .6 1.8 1.8 2.3c-1.2.5-1.8 1.3-1.8 2.3v2.2c0 1.3-.5 2-2 2',
  '/api-generator':
    'M8.6 2.5h2.8l.4 2.1l1.5.9l2-.8l1.4 2.4l-1.6 1.4v3l1.6 1.4l-1.4 2.4l-2-.8l-1.5.9l-.4 2.1H8.6l-.4-2.1l-1.5-.9l-2 .8l-1.4-2.4l1.6-1.4v-3L3.3 7.1l1.4-2.4l2 .8l1.5-.9zM10 7.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
  '/api-worker': 'M6 6h8v8H6zM8 2.5V6M12 2.5V6M8 14v3.5M12 14v3.5M2.5 8H6M2.5 12H6M14 8h3.5M14 12h3.5',
}
const svg = path =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'><path d='${path}'/></svg>`)}")`
const iconCss = Object.entries(ICONS)
  .map(([path, d]) => `.VPSidebar a.link[href="/docs${path}"]{--icon:${svg(d)}}`)
  .join('')
// The examples and the lab are pages beside the guide, not guide routes. Their links
// need a target, or the guide's router opens them in place and shows its 404 page.
const beside = /^(\.\/)?(\.\.\/)+(examples|lab)\//
const site = 'https://planetory.ogre.se'
// A page's description for search results: its frontmatter, or else its first paragraph.
const plain = text =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const firstParagraph = source =>
  source
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .find(block => /^[A-Za-z`*]/.test(block))
const clip = (text, max = 160) => (text.length <= max ? text : text.slice(0, text.lastIndexOf(' ', max - 1)).replace(/[,;:]$/, '') + '…')
export default defineConfig({
  title: 'Planetory',
  description: 'Procedural planets for your three.js project: terrain, oceans, atmosphere, weather, moons and rings.',
  base: '/docs/',
  cleanUrls: true,
  sitemap: { hostname: 'https://planetory.ogre.se/docs/' },
  appearance: 'force-dark',
  outDir: '../site/docs',
  titleTemplate: ':title | Planetory for three.js',
  transformPageData(page, { siteConfig }) {
    if (page.frontmatter.description) return
    const paragraph = firstParagraph(readFileSync(join(siteConfig.srcDir, page.relativePath), 'utf8'))
    if (paragraph) page.description = clip(plain(paragraph))
  },
  transformHead({ pageData, title, description }) {
    if (pageData.isNotFound) return [['meta', { name: 'robots', content: 'noindex' }]]
    const url = `${site}/docs/${pageData.relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')}`
    return [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:type', content: 'article' }],
      ['meta', { property: 'og:site_name', content: 'Planetory' }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { property: 'og:image', content: `${site}/og.jpg` }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ]
  },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/docs/tidal-atlas.svg' }],
    ['style', {}, readFileSync(new URL('../../theme/tokens.css', import.meta.url), 'utf8')],
    ['style', {}, iconCss],
  ],
  ignoreDeadLinks: [beside],
  markdown: {
    config(md) {
      const render = md.renderer.rules.link_open
      md.renderer.rules.link_open = (tokens, idx, ...rest) => {
        if (beside.test(tokens[idx].attrGet('href') ?? '')) tokens[idx].attrSet('target', '_self')
        return render(tokens, idx, ...rest)
      }
    },
  },
  themeConfig: {
    logo: '/tidal-atlas.svg',
    // The site's landing page, one level above the guide.
    logoLink: { link: '/../', target: '_self' },
    nav: [
      { text: 'Builder', link: '/../lab/planet-viewer.html', target: '_self' },
      { text: 'Lab', link: '/../lab/planet-viewer.html?kind=continents&seed=7', target: '_self' },
      { text: 'Examples', link: '/examples' },
    ],
    socialLinks: [
      { icon: 'github', link: 'https://github.com/oscar-green/planetory' },
      { icon: 'npm', link: 'https://www.npmjs.com/package/planetory' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: items([
          ['Get started', '/'],
          ['Your scene', '/scene'],
          ['Worlds', '/customize'],
          ['Live changes', '/editing'],
          ['Save and load', '/saving'],
          ['Quality', '/quality'],
          ['Blueprints', '/blueprint'],
          ['Generate in Node', '/generator'],
          ['Bundlers and workers', '/workers'],
          ['Troubleshooting', '/troubleshooting'],
          ['Examples', '/examples'],
          ['License and credit', '/license'],
        ]),
      },
      {
        text: 'Reference',
        items: items([
          ['planetory', '/api-planetory'],
          ['generator', '/api-generator'],
          ['worker', '/api-worker'],
        ]),
      },
    ],
    outline: { level: [2, 3], label: 'On this page' },
    search: { provider: 'local' },
  },
  vite: {
    publicDir: '../public',
    server: { allowedHosts: ['.cloudroom.run'], hmr: false },
  },
})
