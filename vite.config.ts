import { resolve } from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game and R&D labs work from any GitHub Pages subpath.
  base: './',
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        spherePlanet: resolve(import.meta.dirname, 'sphere-planet.html'),
        continentLab: resolve(import.meta.dirname, 'continent-lab.html'),
        celestialDev: resolve(import.meta.dirname, 'celestial-dev.html'),
        skyboxDev: resolve(import.meta.dirname, 'skybox-dev.html'),
      },
    },
  },
});
