import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command }) => ({
  // Local development runs at the origin root; GitHub Pages uses the repository subpath.
  base: command === 'serve' ? '/' : '/skinny_diary/',
  plugins: [react()],
}))
