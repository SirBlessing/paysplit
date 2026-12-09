import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// In development the browser talks to Vite (localhost:5173) and Vite forwards /api to the backend.
// That keeps everything same-origin, so login cookies just work (no CORS, no third-party cookie rules).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: env.VITE_PROXY_TARGET || 'http://localhost:4000', changeOrigin: true },
      },
    },
  };
});
