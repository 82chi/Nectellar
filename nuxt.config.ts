import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: false,
  runtimeConfig: {
    cloudDevelopment: { enabled: false, url: '', publishableKey: '' },
    googleDevelopment: { enabled: false, allowedSubject: '', accessCookieSeconds: 3600 },
    syncDevelopmentEnabled: false,
    public: { syncWorkspace: false },
  },
  devtools: { enabled: false },
  devServer: { host: '127.0.0.1' },
  css: ['~/assets/css/main.css', '~/assets/css/orbit.css', '~/assets/css/shredder.css', '~/assets/css/auth-preview.css'],
  vite: { plugins: [tailwindcss()] },
  typescript: { strict: true },
  app: {
    head: {
      title: 'Nectellar',
      titleTemplate: '%s',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      ],
    },
  },
})
