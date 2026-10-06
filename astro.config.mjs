import { defineConfig } from 'astro/config';
import svelte from '@astrojs/svelte';

export default defineConfig({
  output: 'static',
  integrations: [svelte()],
  site: 'https://dyllan.to',
  vite: {
    server: {
      watch: {
        usePolling: true,
        interval: 200,
      },
    },
  },
});
