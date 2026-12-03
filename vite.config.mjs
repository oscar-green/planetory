import { defineConfig } from 'vite'
import { readdirSync } from 'node:fs'
export default defineConfig({
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
  server: { host: '0.0.0.0', port: 5353, strictPort: true, open: '/lab/planet-viewer.html?mute=1' },
  build: {
    outDir: 'site',
    rollupOptions: {
      input: [
        'lab/planet-viewer.html',
        'lab/planet-viewer-frame.html',
        'lab/docs/index.html',
        ...readdirSync('examples', { withFileTypes: true })
          .filter(d => d.isDirectory() && d.name !== 'node')
          .map(d => `examples/${d.name}/index.html`),
      ],
    },
  },
})
