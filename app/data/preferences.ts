export type Language = 'ja' | 'en'
export type Theme = 'light' | 'dark'

export interface WeatherLocation {
  name: string
  latitude: number
  longitude: number
}

export interface Preferences {
  language: Language
  theme: Theme
  weatherLocation: WeatherLocation | null
}

export const preferencesKey = 'nectellar.preferences.v1'

function defaultPreferences(): Preferences {
  return { language: 'ja', theme: 'light', weatherLocation: null }
}

export function isWeatherLocation(value: unknown): value is WeatherLocation {
  if (!value || typeof value !== 'object') return false
  const { name, latitude, longitude } = value as Partial<WeatherLocation>
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 60
    && typeof latitude === 'number' && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === 'number' && Number.isFinite(longitude) && Math.abs(longitude) <= 180
}

export function readPreferences(storage?: Pick<Storage, 'getItem'>): Preferences {
  try {
    const raw = storage?.getItem(preferencesKey)
    const value = raw ? JSON.parse(raw) as Partial<Preferences> | null : null
    return {
      language: value?.language === 'en' ? 'en' : 'ja',
      theme: value?.theme === 'dark' ? 'dark' : 'light',
      weatherLocation: isWeatherLocation(value?.weatherLocation) ? value.weatherLocation : null,
    }
  } catch {
    return defaultPreferences()
  }
}
