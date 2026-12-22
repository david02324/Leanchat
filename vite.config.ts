import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Relative base so the same build works under a custom domain, a GitHub Pages subpath, or any other static host.
  base: './',
  build: { target: 'es2022' },
  plugins: [
    svelte(),
    VitePWA({
      // The app decides when to switch to a new version (src/lib/update.ts), so a reload never cuts off a reply.
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'logo.svg', 'apple-touch-icon-180x180.png'],
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,ico}'] },
      manifest: {
        name: 'Leanchat',
        short_name: 'Leanchat',
        description: 'A lean, serverless chat UI for the Claude API. Bring your own key.',
        display: 'standalone',
        start_url: '.',
        scope: '.',
        theme_color: '#161716',
        background_color: '#161716',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
