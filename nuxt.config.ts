import { writeOfflineAssets } from './scripts/offline-assets.mjs'
import tailwindcss from '@tailwindcss/vite'

const { process: { env } } = globalThis as typeof globalThis & {
  process: { env: Record<string, string | undefined> }
}
const devProxyHost = env.NUXT_GOOGLE_DEVELOPMENT_HTTPS_ORIGIN
  ?.match(/^https:\/\/([a-z0-9-]+\.[a-z0-9-]+\.ts\.net)$/)?.[1]

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: false,
  runtimeConfig: {
    cloudDevelopment: { enabled: false, url: '', publishableKey: '' },
    googleDevelopment: { enabled: false, allowedSubject: '', accessCookieSeconds: 3600, httpsOrigin: '' },
    syncDevelopmentEnabled: false,
    syncHostedDevelopmentEnabled: false,
    account: { enabled: false, syncEnabled: false, origin: '', supabaseUrl: '', publishableKey: '', allowedGoogleSubject: '' },
    public: { accountEnabled: false, syncWorkspace: false },
  },
  hooks: {
    'nitro:build:public-assets': writeOfflineAssets,
    'nitro:config'(config) {
      if (!config.dev) config.ignore = [...(config.ignore ?? []), '**/api/dev/**']
    },
  },
  routeRules: {
    '/offline-workspace.js': { headers: { 'Cache-Control': 'no-cache, must-revalidate' } },
    '/offline-assets.json': { headers: { 'Cache-Control': 'no-store' } },
    '/backup': { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } } },
  devtools: { enabled: false },
  devServer: { host: '127.0.0.1' },
  css: ['~/assets/css/main.css', '~/assets/css/orbit.css', '~/assets/css/shredder.css', '~/assets/css/auth-preview.css'],
  vite: {
    plugins: [tailwindcss()],
    server: { allowedHosts: devProxyHost ? [devProxyHost] : [] },
  },
  typescript: { strict: true },
  app: {
    head: {
      title: 'Nectellar',
      titleTemplate: '%s',
      meta: [
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      ],
    },
  },
})
