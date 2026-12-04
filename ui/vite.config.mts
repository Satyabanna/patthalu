import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// The UI runs the game engine from ../src directly in the browser; no server is needed.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  resolve: { alias: { '@engine': fileURLToPath(new URL('../src', import.meta.url)) } },
  // /ws goes to the multiplayer server (npm run server) during development.
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    proxy: {
      '/ws': { target: 'ws://localhost:8080', ws: true },
      '/arena-ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
  build: { outDir: '../dist-ui', emptyOutDir: true },
});
