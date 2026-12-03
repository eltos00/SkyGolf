import { defineConfig } from 'vite';
export default defineConfig({ base: './', build: { target: 'es2020', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 } });
