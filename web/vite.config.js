import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const api = `http://127.0.0.1:${process.env.PORT || 4310}`;

export default defineConfig({
  plugins: [vue()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { '/api': api, '/auth': api, '/oauth': api },
  },
});
