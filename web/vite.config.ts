import { defineConfig } from 'vite';

export default defineConfig({
  // Relative addresses, so the page works in any folder, such as GitHub Pages.
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  server: { port: 5178, strictPort: true },
});
