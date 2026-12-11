import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One origin in dev, like production (deploy/Caddyfile):
//   /            landing site (this app)
//   /admin/login admin sign-in (this app)
//   /admin/*     admin app on :5173
//   /v1/*        API on :4000
const api = process.env.API_PROXY ?? 'http://localhost:4000';
const admin = process.env.ADMIN_PROXY ?? 'http://localhost:5173';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/v1': { target: api, changeOrigin: true },
      '/admin': {
        target: admin,
        changeOrigin: true,
        ws: true,
        bypass: (req) => (req.url?.split('?')[0].replace(/\/+$/, '') === '/admin/login' ? '/index.html' : undefined),
      },
    },
  },
});
