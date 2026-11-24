import type { RushEntry } from '../data/models'

export const rushHoldDelay = 280

export function externalUrl(value: string | undefined): string | undefined {
  if (!value) return
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      return url.href
    }
  } catch {
    return
  }
}

export function normalizeRushUrl(value: string): string | undefined {
  const input = value.trim()
  if (!input || /[\s\\\u0000-\u001f\u007f]/.test(input) || input.startsWith('/')) return
  if (/^https?:\/\//i.test(input)) return externalUrl(input)
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) return
  const full = externalUrl('https://' + input)
  if (!full) return
  const { hostname } = new URL(full)
  if (!hostname.includes('.') && hostname !== 'localhost' && !hostname.startsWith('[')) return
  return full
}

export function selectRushEntries(entries: readonly RushEntry[], query: string) {
  const needle = query.trim().normalize('NFKC').toLowerCase()
  return entries
    .filter(entry => entry.name.normalize('NFKC').toLowerCase().includes(needle))
    .sort((left, right) => left.position - right.position || left.id.localeCompare(right.id))
}
