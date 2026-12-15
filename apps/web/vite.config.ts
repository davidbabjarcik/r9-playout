import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const engine = process.env.R9_ENGINE ?? 'http://localhost:8650';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: true, target: 'chrome110' },
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: engine.replace('http', 'ws'), ws: true },
      '/media': engine, '/peaks': engine, '/upload': engine, '/export': engine, '/api': engine,
    },
  },
});
