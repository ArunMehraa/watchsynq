import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'synq-page-media',
      async configureServer(server) {
        const env = loadEnv(mode, server.config.root)
        const { handleResolveMedia } = await import('./server/resolve-media-handler.mjs')
        server.middlewares.use('/api/resolve-media', (request, response) => {
          void handleResolveMedia(request, response, env)
        })
      },
    },
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/@supabase/')) return 'supabase'
        },
      },
    },
  },
}))
