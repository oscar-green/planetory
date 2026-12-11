import { legacyDocs } from './scripts/siteRouting.mjs'
import { defineConfig } from 'vite'
import { readdirSync, readFileSync } from 'node:fs'

// Chrome checks the favicon again when an orbit updates the lab's shareable URL.
const labIcon = 'data:image/svg+xml;base64,' + readFileSync(new URL('./public/tidal-atlas.svg', import.meta.url)).toString('base64')

export default defineConfig({
  plugins: [
    legacyDocs(),
    {
      name: 'planetory-favicon',
      transformIndexHtml(_html, { path }) {
        const href = path === '/lab/planet-viewer.html' ? labIcon : '/tidal-atlas.svg'
        return [{ tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href }, injectTo: 'head' }]
      },
    },
  ],
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
  server: {
    host: '0.0.0.0',
    // Any machine on your tailnet, for `npm run lab -- --host`.
    allowedHosts: ['.ts.net'],
    port: 5353,
    strictPort: true,
    open: '/lab/planet-viewer.html',
    proxy: { '/docs/': 'http://127.0.0.1:5357' },
  },
  build: {
    outDir: 'site',
    rollupOptions: {
      input: [
        'index.html',
        'lab/planet-viewer.html',
        'lab/planet-viewer-frame.html',
        ...readdirSync('examples', { withFileTypes: true })
          .filter(d => d.isDirectory() && d.name !== 'node')
          .map(d => `examples/${d.name}/index.html`),
      ],
    },
  },
})
