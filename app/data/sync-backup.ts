import type { OrbitEvent, RushEntry, ShredderHistoryEvent, ShredderTask } from './models'
import { isWeatherLocation, preferencesKey } from './preferences.ts'
import { databaseName, databaseVersion } from './database.ts'

const stores = ['orbitEvents', 'shredderTasks', 'shredderHistory', 'rushEntries'] as const
type Collection = typeof stores[number]
type Records = {
  orbitEvents: OrbitEvent[]
  shredderTasks: ShredderTask[]
  shredderHistory: ShredderHistoryEvent[]
  rushEntries: RushEntry[]
}
export interface DeviceSource {
  label: string
  origin: string
  container: 'safari' | 'standalone' | 'desktop'
}
type BackupContents = {
  version: 1
  exportId: string
  capturedAt: string
  source: DeviceSource
  records: Records
  originalDatabase?: 'present' | 'absent'
  preferences: string | null
}
export type DeviceBackup = BackupContents & {
  hash: string
  counts: Record<Collection, number>
}

export function canonicalJSON(value: unknown): string {
  return JSON.stringify(value, (_key, field) => {
    if (field === null || typeof field !== 'object' || Array.isArray(field)) return field
    return Object.fromEntries(Object.entries(field).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
  })
}

async function sha256(value: unknown) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJSON(value)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

function counts(records: Records) {
  return {
    orbitEvents: records.orbitEvents.length,
    shredderTasks: records.shredderTasks.length,
    shredderHistory: records.shredderHistory.length,
    rushEntries: records.rushEntries.length,
  }
}

async function readOriginal(factory: IDBFactory): Promise<Records | null> {
  const database = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = factory.open(databaseName, databaseVersion)
    let absent = false
    request.onupgradeneeded = event => {
      absent = event.oldVersion === 0
      request.transaction?.abort()
    }
    request.onblocked = () => reject(new Error('Existing Nectellar database is blocked'))
    request.onerror = () => {
      if (absent && request.error?.name === 'AbortError') resolve(null)
      else reject(new Error('Existing Nectellar database could not be read'))
    }
    request.onsuccess = () => resolve(request.result)
  })
  if (!database) return null
  try {
    return await new Promise<Records>((resolve, reject) => {
      const tx = database.transaction(stores, 'readonly')
      const orbitEvents = tx.objectStore('orbitEvents').getAll()
      const shredderTasks = tx.objectStore('shredderTasks').getAll()
      const shredderHistory = tx.objectStore('shredderHistory').getAll()
      const rushEntries = tx.objectStore('rushEntries').getAll()
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve({
        orbitEvents: orbitEvents.result, shredderTasks: shredderTasks.result,
        shredderHistory: shredderHistory.result, rushEntries: rushEntries.result,
      })
    })
  } finally {
    database.close()
  }
}

export async function captureDeviceBackup(
  source: DeviceSource, factory: IDBFactory, storage: Pick<Storage, 'getItem'>,
): Promise<DeviceBackup> {
  const before = storage.getItem(preferencesKey)
  const original = await readOriginal(factory)
  const records = original ?? { orbitEvents: [], shredderTasks: [], shredderHistory: [], rushEntries: [] }
  if (before !== storage.getItem(preferencesKey)) throw new Error('Preferences changed during backup')
  const contents: BackupContents = {
    version: 1, source, records, preferences: before, originalDatabase: original ? 'present' : 'absent',
    exportId: crypto.randomUUID(), capturedAt: new Date().toISOString(),
  }
  return validateDeviceBackup({ ...contents, hash: await sha256(contents), counts: counts(records) })
}

export async function validateDeviceBackup(backup: DeviceBackup) {
  const { hash, counts: recordedCounts, ...contents } = backup
  if (contents.version !== 1 || typeof contents.source?.label !== 'string'
    || !contents.source.label.trim() || !['safari', 'standalone', 'desktop'].includes(contents.source.container)
    || (contents.originalDatabase !== undefined && contents.originalDatabase !== 'present' && contents.originalDatabase !== 'absent')
    || (contents.originalDatabase === 'absent' && Object.values(recordedCounts).some(count => count !== 0))
    || (contents.preferences !== null && typeof contents.preferences !== 'string')
    || canonicalJSON(recordedCounts) !== canonicalJSON(counts(contents.records))
    || hash !== await sha256(contents)) throw new Error('Backup integrity check failed')
  for (const store of stores) {
    const items = contents.records[store]
    if (items.some(item => typeof item?.id !== 'string' || !item.id.trim())
      || new Set(items.map(item => item.id)).size !== items.length) throw new Error('Invalid backup IDs')
  }
  const tasks = new Map(contents.records.shredderTasks.map(task => [task.id, task]))
  const history = new Map(contents.records.shredderHistory.map(event => [event.id, event]))
  function completionMatches(id: string, taskId: string) {
    const completion = history.get(id)
    return completion?.kind === 'completed' && completion.taskId === taskId
  }
  for (const task of tasks.values()) {
    if ((task.status === 'completed') !== (task.currentCompletionId !== null)
      || (task.currentCompletionId && !completionMatches(task.currentCompletionId, task.id))) {
      throw new Error('Broken active completion in backup')
    }
  }
  for (const event of history.values()) {
    if (!tasks.has(event.taskId) || (event.kind === 'reopened' && !completionMatches(event.completionId, event.taskId))) {
      throw new Error('Broken history reference in backup')
    }
  }
  return backup
}

async function backupKey(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const password = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    password, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

function base64(bytes: Uint8Array) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary)
}

function decodeBase64(value: string) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0))
}

export async function encryptDeviceBackup(backup: DeviceBackup, passphrase: string) {
  if (passphrase.length < 12) throw new Error('Use a passphrase of at least 12 characters')
  await validateDeviceBackup(backup)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await backupKey(passphrase, salt),
    new TextEncoder().encode(JSON.stringify(backup)))
  return { version: 1, salt: base64(salt), iv: base64(iv), payload: base64(new Uint8Array(cipher)) }
}

export async function decryptDeviceBackup(file: Awaited<ReturnType<typeof encryptDeviceBackup>>, passphrase: string) {
  if (file.version !== 1) throw new Error('Unknown encrypted backup version')
  const salt = decodeBase64(file.salt)
  const iv = decodeBase64(file.iv)
  if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid encrypted backup')
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await backupKey(passphrase, salt),
    decodeBase64(file.payload))
  return validateDeviceBackup(JSON.parse(new TextDecoder().decode(plain)))
}

export async function compareDeviceBackups(primary: DeviceBackup, secondary: DeviceBackup) {
  await Promise.all([validateDeviceBackup(primary), validateDeviceBackup(secondary)])
  const records = stores.map(store => {
    const baseline = new Map(primary.records[store].map(row => [row.id, row]))
    const matches: string[] = []
    const conflicts: string[] = []
    const additions: string[] = []
    const possibleDuplicates: { primary: string; secondary: string }[] = []
    const byContents = new Map<string, string[]>()
    const content = (row: Records[Collection][number]) => {
      const { id: _, ...fields } = row
      return canonicalJSON(fields)
    }
    for (const row of baseline.values()) {
      const contents = content(row)
      const ids = byContents.get(contents) ?? []
      ids.push(row.id)
      byContents.set(contents, ids)
    }
    for (const row of secondary.records[store]) {
      const existing = baseline.get(row.id)
      if (!existing) {
        additions.push(row.id)
        for (const id of byContents.get(content(row)) ?? []) possibleDuplicates.push({ primary: id, secondary: row.id })
      } else if (canonicalJSON(existing) === canonicalJSON(row)) {
        matches.push(row.id)
      } else {
        conflicts.push(row.id)
      }
    }
    return { store, matches, conflicts, additions, possibleDuplicates }
  })
  const preferenceKeys = ['language', 'theme', 'weatherMode', 'weatherLocation'] as const
  const first = primary.preferences === null ? {} : JSON.parse(primary.preferences) ?? {}
  const second = secondary.preferences === null ? {} : JSON.parse(secondary.preferences) ?? {}
  const preferenceDifferences = preferenceKeys.filter(key => canonicalJSON(first[key]) !== canonicalJSON(second[key]))
  return { records, preferenceDifferences }
}

export async function prepareDeviceSeed(backup: DeviceBackup) {
  await validateDeviceBackup(backup)
  const raw = backup.preferences === null ? {} : JSON.parse(backup.preferences)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid backup preferences')
  const preferences: Record<string, unknown> = {}
  if (Object.hasOwn(raw, 'language')) {
    if (raw.language !== 'ja' && raw.language !== 'en') throw new Error('Invalid language')
    preferences.language = raw.language
  }
  if (Object.hasOwn(raw, 'theme')) {
    if (raw.theme !== 'light' && raw.theme !== 'dark') throw new Error('Invalid theme')
    preferences.theme = raw.theme
  }
  if (Object.hasOwn(raw, 'weatherMode') || Object.hasOwn(raw, 'weatherLocation')) {
    const mode = raw.weatherMode ?? 'manual'
    const location = raw.weatherLocation ?? null
    if ((mode !== 'manual' && mode !== 'auto') || (location !== null && !isWeatherLocation(location))) {
      throw new Error('Invalid weather preferences')
    }
    preferences.weather = { mode, location }
  }
  return { p_export_id: backup.exportId, p_records: backup.records, p_preferences: preferences }
}
