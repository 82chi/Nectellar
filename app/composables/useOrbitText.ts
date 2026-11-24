import type { OrbitEvent } from '../data/models'
import { ja, en } from '../i18n/orbit'
import type { OrbitMessage } from '../i18n/orbit'
import { dateLabel } from '../utils/orbit-dates'

export function useOrbitText() {
  const { preferences } = usePreferences()
  const language = computed(() => preferences.value.language)

  function t(key: OrbitMessage) {
    return (language.value === 'ja' ? ja : en)[key]
  }

  function count(key: 'count' | 'overflow' | 'todayCount', value: number) {
    if (language.value === 'en' && value === 1) {
      if (key === 'count') return '1 event'
      if (key === 'todayCount') return '1 event today'
    }
    return t(key).replace('{n}', String(value))
  }

  function format(date: string, options: Intl.DateTimeFormatOptions) {
    return dateLabel(date, language.value, options)
  }

  function time(event: OrbitEvent) {
    if (event.allDay) return t('allDay')
    if (event.endTime === null) return event.startTime + ' · ' + t('noEndTime')
    return event.startTime + '–' + event.endTime
  }

  return { t, count, format, time }
}
