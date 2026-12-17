import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // MapLibre 6 loads its worker from a sibling .mjs file; pre-bundling breaks that URL.
  optimizeDeps: { exclude: ['maplibre-gl'] },
  test: { environment: 'node' },
})
