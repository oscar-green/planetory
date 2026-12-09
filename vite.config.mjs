import { legacyDocs } from './scripts/siteRouting.mjs'
import { defineConfig } from 'vite'
import { readdirSync } from 'node:fs'
export default defineConfig({
  plugins: [
    legacyDocs(),
    {
      name: 'planetory-favicon',
      transformIndexHtml() {
        return [{ tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href: '/tidal-atlas.svg' }, injectTo: 'head' }]
      },
    },
  ],
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
  server: {
    host: '0.0.0.0',
    // Any machine on your tailnet, for `yarn lab --host`.
    allowedHosts: ['.ts.net'],
    port: 5353,
    strictPort: true,
    open: '/lab/planet-viewer.html?mute=1',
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
