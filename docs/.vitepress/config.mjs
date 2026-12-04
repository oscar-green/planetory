import { defineConfig } from 'vitepress'
import { readFileSync } from 'node:fs'
const items = pairs => pairs.map(([text, path]) => ({ text, link: `${path}?mute=1` }))
export default defineConfig({
  title: 'Planetory',
  description: 'Procedural planets for your three.js project.',
  base: '/docs/',
  cleanUrls: true,
  appearance: 'force-dark',
  outDir: '../site/docs',
  head: [['style', {}, readFileSync(new URL('../../theme/tokens.css', import.meta.url), 'utf8')]],
  ignoreDeadLinks: [/^(\.\/)?(\.\.\/)+(examples|lab)\//],
  themeConfig: {
    nav: [
      { text: 'Wizard', link: '/../lab/planet-viewer.html?mute=1' },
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
      {
        text: 'Internals',
        collapsed: true,
        items: items([
          ['Renderer contract', '/internals/renderer'],
          ['Wizard contract', '/internals/wizard'],
          ['Maintaining the docs', '/internals/documentation'],
        ]),
      },
    ],
    outline: { level: [2, 3], label: 'On this page' },
    search: { provider: 'local' },
  },
  vite: {
    server: { allowedHosts: ['.cloudroom.run'], hmr: false },
  },
})
