export default defineNuxtPlugin(nuxt => {
  if (import.meta.dev || !useCloudWorkspaceEnabled() || !('serviceWorker' in navigator)) return

  nuxt.hook('app:mounted', () => {
    if (navigator.onLine === false) return
    void (async () => {
      await navigator.serviceWorker.register('/offline-workspace.js', { updateViaCache: 'none' })
      const registration = await navigator.serviceWorker.ready
      registration.active?.postMessage({ type: 'warm-workspace' })
    })().catch(() => undefined)
  })
})
