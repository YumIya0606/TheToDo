import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    /**
     * Only watch the interface.
     *
     * Vite watches the whole project by default, so rebuilding the reading engine
     * or editing a tool or a test told the dev server to reload the page — and the
     * student lost whatever they were looking at, in the middle of reading a
     * message. The engine is a separate process reached over a port; nothing it
     * writes can affect the frontend bundle.
     */
    watch: {
      ignored: ['**/engine/**', '**/tools/**', '**/src-tauri/**', '**/docs/**', '**/dist/**'],
    },
  },
  build: {
    target: ['es2021', 'chrome100', 'safari15'],
    minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_DEBUG,
  },
})
