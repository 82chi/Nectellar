import { en, ja } from '../i18n/rush'
import type { RushLabel } from '../i18n/rush'

export function useRushText() {
  const { preferences } = usePreferences()
  return (key: RushLabel) => (preferences.value.language === 'ja' ? ja : en)[key]
}
