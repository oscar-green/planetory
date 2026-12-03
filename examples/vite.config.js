import { defineConfig } from 'vite'
export default defineConfig({
  optimizeDeps: { exclude: ['planetory'] },
  resolve: { dedupe: ['three'] },
})
