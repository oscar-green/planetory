import { defineConfig } from 'vitepress'
import { readFileSync } from 'node:fs'
const items = pairs => pairs.map(([text, path]) => ({ text, link: `${path}?mute=1` }))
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
  ignoreDeadLinks: [/^(\.\/)?(\.\.\/)+(examples|lab)\//],
  themeConfig: {
    logo: '/tidal-atlas.svg',
    // The site's landing page, one level above the guide.
    logoLink: { link: '/../?mute=1', target: '_self' },
    nav: [
      { text: 'Builder', link: '/../lab/planet-viewer.html?mute=1' },
      { text: 'Editor', link: '/../lab/planet-viewer.html?mute=1&kind=continents&seed=7' },
      { text: 'Examples', link: '/examples?mute=1' },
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
