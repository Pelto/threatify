import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const here = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: here,
  base: './',
  plugins: [react()],
  resolve: { alias: { '@core': path.resolve(here, '../src') } },
  build: { outDir: path.resolve(here, '../dist/web'), emptyOutDir: true },
})
