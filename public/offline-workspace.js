/* Only cache the public app shell and its static assets. Account and sync requests bypass this worker. */
const cacheName = 'nectellar-workspace-shell-v1'
const shellPath = '/'
const origin = self.location.origin

function usable(response) {
  return response.ok && !response.redirected && new URL(response.url).origin === origin
}

function assetPath(path) {
  return /^\/_nuxt\/[\w./-]+\.(?:js|mjs|css|woff2?|svg|png)$/.test(path)
    || path === '/favicon.svg'
}

function workspacePage(path) {
  return path === '/' || path === '/orbit' || /^\/tasks(?:\/[\w-]+)?\/?$/.test(path)
}

async function updateShell(cache, response, assets) {
  if (!usable(response) || !response.headers.get('content-type')?.includes('text/html')) return response
  const html = await response.clone().text()
  if (html.includes('syncWorkspace:true') || html.includes('syncWorkspace:"true"')) {
    if (assets) {
      const entryAssets = [...html.matchAll(/(?:src|href)="(\/_nuxt\/[\w./-]+)"/g)].map(match => match[1])
      await warmAssets(cache, [...new Set([...entryAssets, ...assets])])
      await cache.put(shellPath, response.clone())
    }
  } else {
    await cache.delete(shellPath)
    await self.registration.unregister()
  }
  return response
}

async function warmAssets(cache, assets) {
  await Promise.all(assets.map(async path => {
    if (!assetPath(path) || await cache.match(path)) return
    const response = await fetch(path)
    if (!usable(response) || response.headers.get('content-type')?.includes('text/html')) {
      throw new Error('Offline asset unavailable')
    }
    await cache.put(path, response)
  }))
}

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', event => {
  if (event.data?.type !== 'warm-workspace' || !Array.isArray(event.data.assets)) return
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    const response = await fetch(shellPath, { cache: 'no-store' })
    await updateShell(cache, response, event.data.assets.filter(path => typeof path === 'string'))
    event.ports[0]?.postMessage('ready')
  })().catch(() => undefined))
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== origin) return
  if (request.mode === 'navigate' && workspacePage(url.pathname)) {
    const cache = caches.open(cacheName)
    const online = fetch(request).then(async response => {
      if (url.pathname === '/') await updateShell(await cache, response)
      return response
    })
    // A current deployment wins on a healthy connection. The local shell wins on a stalled connection.
    event.respondWith(cache.then(async store => {
      const saved = await store.match(shellPath)
      if (!saved) return online
      let timer
      try {
        return await Promise.race([
          online.then(response => response.status >= 500 ? saved : response, () => saved),
          new Promise(resolve => { timer = setTimeout(resolve, 350, saved) }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }))
    event.waitUntil(online.catch(() => undefined))
  } else if (assetPath(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName)
      const saved = await cache.match(request)
      if (saved) return saved
      const response = await fetch(request)
      if (usable(response) && !response.headers.get('content-type')?.includes('text/html')) {
        await cache.put(request, response.clone())
      }
      return response
    })())
  }
})
