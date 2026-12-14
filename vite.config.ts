import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // GitHub Pages serves this repository under /skinny_diary/ rather than /
  base: '/skinny_diary/',
  plugins: [react()],
})
