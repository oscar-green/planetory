import { defineConfig } from 'vitepress'
import { readFileSync } from 'node:fs'
const items = pairs => pairs.map(([text, path]) => ({ text, link: path }))
// The examples and the lab are pages beside the guide, not guide routes. Their links
// need a target, or the guide's router opens them in place and shows its 404 page.
const beside = /^(\.\/)?(\.\.\/)+(examples|lab)\//
export default defineConfig({
  title: 'Planetory',
  description: 'Procedural planets for your three.js project.',
  base: '/docs/',
  cleanUrls: true,
  sitemap: { hostname: 'https://planetory.ogre.se/docs/' },
  appearance: 'force-dark',
  outDir: '../site/docs',
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/docs/tidal-atlas.svg' }],
    ['style', {}, readFileSync(new URL('../../theme/tokens.css', import.meta.url), 'utf8')],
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
      { text: 'Editor', link: '/../lab/planet-viewer.html?kind=continents&seed=7', target: '_self' },
      { text: 'Examples', link: '/examples' },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/oscar-green/planetory' }],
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
