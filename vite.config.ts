import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game works from any GitHub Pages project subpath.
  base: './',
  server: {
    port: 5173,
    host: true,
  },
});
