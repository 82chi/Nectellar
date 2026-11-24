import { preferencesKey, readPreferences } from '../data/preferences'
import type { Preferences } from '../data/preferences'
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
  const preferences = useState<Preferences>('preferences', initialPreferences)
  const saveError = useState('preferences-save-error', () => false)

  function save(changes: Partial<Preferences>) {
    const next = { ...preferences.value, ...changes }
    try {
      window.localStorage.setItem(preferencesKey, JSON.stringify(next))
      preferences.value = next
      saveError.value = false
      return true
    } catch {
      saveError.value = true
      return false
    }
  }

  function t(key: Message) {
    return (preferences.value.language === 'ja' ? ja : en)[key]
  }

  return { preferences: readonly(preferences), saveError: readonly(saveError), save, t }
}
