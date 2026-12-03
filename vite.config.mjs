import { defineConfig } from 'vite'
export default defineConfig({
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
  server: { host: '0.0.0.0', port: 5353, strictPort: true, open: '/lab/planet-viewer.html?mute=1' },
})
