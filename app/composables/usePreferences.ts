import { preferencesKey, readPreferences } from '../data/preferences'
import type { Preferences } from '../data/preferences'
import { cloudPreferences, getSyncWorkspace } from '../data/sync-workspace'
import type { SyncState } from '../data/sync'
import { en, ja } from '../i18n/messages'
import type { Message } from '../i18n/messages'

function initialPreferences() {
  if (import.meta.client) {
    try {
      return readPreferences(window.localStorage)
    } catch {
      return readPreferences()
    }
  }
  return readPreferences()
}

export function usePreferences() {
  const remote = import.meta.dev && String(useRuntimeConfig().public.syncWorkspace) === 'true'
  const preferences = useState<Preferences>('preferences', remote ? () => readPreferences() : initialPreferences)
  const saveError = useState('preferences-save-error', () => false)
  const synced = useState<SyncState | null>('sync-workspace-state', () => null)
  const displayed = computed(() => remote ? cloudPreferences(synced.value?.snapshot?.data, preferences.value) : preferences.value)

  async function save(changes: Partial<Preferences>) {
    const next = { ...displayed.value, ...changes }
    try {
      if (remote) {
        const workspace = getSyncWorkspace()
        if (!workspace) throw new Error('Authenticated sync workspace required')
        await workspace.savePreferences(changes, displayed.value)
      } else {
        window.localStorage.setItem(preferencesKey, JSON.stringify(next))
        preferences.value = next
      }
      saveError.value = false
      return true
    } catch {
      saveError.value = true
      return false
    }
  }

  function t(key: Message) {
    return (displayed.value.language === 'ja' ? ja : en)[key]
  }

  return { preferences: displayed, saveError: readonly(saveError), save, t }
}
