import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const page = (name) => fileURLToPath(new URL(name, import.meta.url))

// Due pagine: gli strumenti di prova (index.html) e l'interfaccia vera di Fumettario (app.html), che riusa il codice di ../frontend.
// React deve essere uno solo: resolve.dedupe lo prende da questa cartella anche per i file del frontend.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { input: { index: page('index.html'), app: page('app.html') } },
  },
  server: { fs: { allow: ['..'] } },
})
