import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages: https://firstund.github.io/figura-block-maker/
export default defineConfig({
  base: process.env.PAGES_BASE ?? '/figura-block-maker/',
  plugins: [react()],
  test: { environment: 'node' },
} as any)
