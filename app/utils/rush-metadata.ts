import { externalUrl } from './rush.ts'

export interface RushMetadata { name?: string; iconUrl?: string }

function requestUrl(input: string) {
  const url = new URL(input)
  url.search = ''
  url.hash = ''
  return url.href
}

async function readPublic(input: string, signal: AbortSignal, maxBytes: number, accepts: (type: string) => boolean) {
  const url = externalUrl(input)
  if (!url) return
  const response = await fetch(requestUrl(url), {
    mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal,
  })
  const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (!response.ok || !accepts(type) || !response.body) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }

  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { data, type, url }
}

export async function fetchRushMetadata(url: string, signal: AbortSignal): Promise<RushMetadata | undefined> {
  const result = await readPublic(url, signal, 1024 * 1024, type => type === 'text/html' || type === 'application/xhtml+xml')
  if (!result) return

  // A detached template keeps scripts and remote elements inert.
  const template = document.createElement('template')
  template.innerHTML = new TextDecoder().decode(result.data)
  const content = template.content
  const name = [
    content.querySelector('meta[property="og:site_name"]')?.getAttribute('content'),
    content.querySelector('title')?.textContent,
    content.querySelector('meta[property="og:title"]')?.getAttribute('content'),
  ].map(value => value?.trim().replace(/\s+/g, ' ')).find(Boolean)?.slice(0, 100)
  const paths = [...content.querySelectorAll('link[rel~="icon" i][href], link[rel~="apple-touch-icon" i][href]')]
    .map(link => link.getAttribute('href'))
  const iconUrl = paths.flatMap(path => {
    if (!path?.trim()) return []
    try {
      const safe = externalUrl(new URL(path, result.url).href)
      return safe ? [safe] : []
    } catch {
      return []
    }
  })[0]
  return { name, iconUrl }
}

export async function fetchRushIcon(url: string, signal: AbortSignal) {
  const result = await readPublic(url, signal, 512 * 1024, type => /^image\/(?:png|jpeg|webp|gif|svg\+xml|vnd\.microsoft\.icon|x-icon|avif)$/.test(type))
  return result ? new Blob([result.data], { type: result.type }) : undefined
}
