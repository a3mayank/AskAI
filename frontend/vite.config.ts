import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('../', import.meta.url)), '');
  return {
    plugins: [vue()],
    server: {
      host: '127.0.0.1', port: 5173,
      proxy: { '/api': { target: process.env.BACKEND_URL ?? env.BACKEND_URL ?? `http://127.0.0.1:${env.BACKEND_PORT || 3000}`, rewrite: (path) => path.replace(/^\/api/, '') } },
    },
  };
});
