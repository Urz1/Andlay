import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The admin app is served under /admin/ behind the same origin as the landing
// site and the API (see deploy/Caddyfile). Set ADMIN_BASE=/ to serve it at the root.
const base = process.env.ADMIN_BASE ?? '/admin/';
const api = { '/v1': { target: process.env.API_PROXY ?? 'http://localhost:4000', changeOrigin: true } };

export default defineConfig({
  base,
  plugins: [react()],
  server: { proxy: api },
  preview: { proxy: api },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'icons-vendor': ['lucide-react'],
        },
      },
    },
  },
});
