import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Development only listens on 127.0.0.1. SKANS_* variables let the end-to-end tests run a second
// copy on other ports without disturbing the normal dev server.
const apiPort = Number(process.env.SKANS_API_PORT || 4200);
const webPort = Number(process.env.SKANS_WEB_PORT || 5173);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: webPort,
    strictPort: true,
    proxy: { '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
  },
  preview: { host: '127.0.0.1', port: webPort, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
});
