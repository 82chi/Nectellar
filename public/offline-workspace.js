// Only cache the public workspace shell and static files. Never intercept account or sync traffic.
const cacheName = 'nectellar-workspace-shell-v1'
const shellPath = '/'
const origin = self.location.origin
const reloads = new Map()
let warming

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

async function download(path) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(12000) })
  if (!usable(response)) throw new Error('Unavailable')
  return response
}

async function prepare() {
  const cache = await caches.open(cacheName)
  const shell = await download(shellPath)
  const html = await shell.clone().text()
  const id = html.match(/\bbuildId:"([\w-]+)"/)?.[1]
  if (!id || !shell.headers.get('content-type')?.includes('text/html')
    || !/syncWorkspace:(?:true|"true")/.test(html)) throw new Error('Invalid workspace')
  const manifest = await (await download('/offline-assets.json')).json()
  if (manifest.id !== id || !Array.isArray(manifest.assets) || !manifest.assets.length
    || !manifest.assets.every(assetPath)) throw new Error('Build changed during update')
  const assets = new Set(manifest.assets)
  for (const match of html.matchAll(/(?:src|href)="(\/_nuxt\/[\w./-]+)"/g)) {
    if (!assets.has(match[1])) throw new Error('Missing entry asset')
  }
  // Keep the previous shell intact until all new chunks are available.
  await Promise.all([...assets].map(async path => {
    if (await cache.match(path)) return
    const response = await download(path)
    const type = response.headers.get('content-type') || ''
    if (type.includes('text/html') || (path.endsWith('.js') && !type.includes('javascript'))
      || (path.endsWith('.css') && !type.includes('text/css'))) throw new Error('Invalid asset')
    await cache.put(path, response)
  }))
  await cache.put(shellPath, shell)
  return id
}

function warm() {
  if (!warming) warming = prepare().finally(() => { warming = undefined })
  return warming
}

self.addEventListener('install', event => {
  // A pre-button app still registers this same worker. Stage its next launch without
  // interrupting an edit in the currently open document.
  event.waitUntil((async () => {
    if (self.registration.active) await warm().catch(() => undefined)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', event => {
  const { type, buildId } = event.data ?? {}
  if (type !== 'warm-workspace' && type !== 'check-update') return
  const reply = event.ports[0]
  event.waitUntil((async () => {
    try {
      const id = await warm()
      if (type === 'check-update') {
        if (id !== buildId && event.source?.id) reloads.set(event.source.id, Date.now() + 15000)
        reply?.postMessage(id === buildId ? 'current' : 'updated')
      } else reply?.postMessage('ready')
    } catch {
      reply?.postMessage('failed')
    }
  })())
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== origin) return
  if (request.mode === 'navigate' && workspacePage(url.pathname)) {
    const cache = caches.open(cacheName)
    const client = event.replacesClientId || event.clientId
    const prepared = reloads.get(client) > Date.now()
    if (client) reloads.delete(client)
    if (prepared) {
      event.respondWith(cache.then(async store => (await store.match(shellPath)) ?? fetch(request)))
      return
    }
    const online = fetch(request)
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
