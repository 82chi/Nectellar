export type Language = 'ja' | 'en'
export type Theme = 'light' | 'dark'

export interface WeatherCoordinates {
  latitude: number
  longitude: number
}

export interface WeatherLocation extends WeatherCoordinates {
  name: string
}

export interface Preferences {
  language: Language
  theme: Theme
  weatherLocation: WeatherLocation | null
  weatherMode: 'manual' | 'auto'
}

export const preferencesKey = 'nectellar.preferences.v1'

function defaultPreferences(): Preferences {
  return { language: 'ja', theme: 'light', weatherLocation: null, weatherMode: 'manual' }
}

export function isWeatherCoordinates(value: unknown): value is WeatherCoordinates {
  if (!value || typeof value !== 'object') return false
  const { latitude, longitude } = value as Partial<WeatherCoordinates>
  return typeof latitude === 'number' && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === 'number' && Number.isFinite(longitude) && Math.abs(longitude) <= 180
}

export function isWeatherLocation(value: unknown): value is WeatherLocation {
  if (!isWeatherCoordinates(value)) return false
  const { name } = value as Partial<WeatherLocation>
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 60
}

export function readPreferences(storage?: { getItem(key: string): string | null }): Preferences {
  try {
    const raw = storage?.getItem(preferencesKey)
    const value = raw ? JSON.parse(raw) as Partial<Preferences> | null : null
    return {
      language: value?.language === 'en' ? 'en' : 'ja',
      theme: value?.theme === 'dark' ? 'dark' : 'light',
      weatherLocation: isWeatherLocation(value?.weatherLocation) ? value.weatherLocation : null,
      weatherMode: value?.weatherMode === 'auto' ? 'auto' : 'manual',
    }
  } catch {
    return defaultPreferences()
  }
}
