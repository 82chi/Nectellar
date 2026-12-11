export default defineNuxtPlugin(nuxt => {
  if (import.meta.dev || !useCloudWorkspaceEnabled() || !('serviceWorker' in navigator)) return
  const router = useRouter()

  nuxt.hook('app:mounted', () => {
    if (navigator.onLine === false) return
    void (async () => {
      await navigator.serviceWorker.register('/offline-workspace.js')
      const registration = await navigator.serviceWorker.ready
      // Warm lazy route chunks without routing or requesting any user data.
      await Promise.all(['/orbit', '/tasks', '/tasks/history', '/tasks/offline-placeholder'].map(
        path => preloadRouteComponents(path, router),
      ))
      const assets = performance.getEntriesByType('resource').map(entry => new URL(entry.name))
        .filter(url => url.origin === location.origin && (url.pathname.startsWith('/_nuxt/') || url.pathname === '/favicon.svg'))
        .map(url => url.pathname)
      registration.active?.postMessage({ type: 'warm-workspace', assets })
    })().catch(() => undefined)
  })
})
