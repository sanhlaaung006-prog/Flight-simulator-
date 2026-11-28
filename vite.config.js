import { defineConfig } from 'vite';

// The preview sandbox proxies the dev server through a generated host, so the
// server must bind to 0.0.0.0 and accept whatever Host header it receives.
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
