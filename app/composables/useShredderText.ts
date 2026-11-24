import { dateLabel } from '../utils/orbit-dates'
import { en, ja } from '../i18n/shredder'
import type { ShredderMessage } from '../i18n/shredder'

export function useShredderText() {
  const { preferences } = usePreferences()
  function t(key: ShredderMessage) {
    return (preferences.value.language === 'ja' ? ja : en)[key]
  }
  function format(date: string, options: Intl.DateTimeFormatOptions) {
    return dateLabel(date, preferences.value.language, options)
  }
  function count(total: number) {
    return t('unfinished').replace('{n}', String(total))
  }
  return { t, format, count }
}
