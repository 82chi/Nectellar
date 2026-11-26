import type { WeatherCoordinates } from '../data/preferences'

export type WeatherKind = 'clear' | 'partlyCloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm'

export interface CurrentWeather {
  temperature: number
  kind: WeatherKind
}

function weatherKind(code: unknown): WeatherKind | undefined {
  if (code === 0) return 'clear'
  if (code === 1 || code === 2) return 'partlyCloudy'
  if (code === 3) return 'cloudy'
  if (code === 45 || code === 48) return 'fog'
  if (typeof code !== 'number') return
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow'
  if ([95, 96, 99].includes(code)) return 'storm'
}

export function parseCurrentWeather(value: unknown): CurrentWeather | null {
  if (!value || typeof value !== 'object' || !('current' in value)) return null
  const current = value.current
  if (!current || typeof current !== 'object') return null
  const { temperature_2m: temperature, weather_code: code } = current as Record<string, unknown>
  const kind = weatherKind(code)
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || !kind) return null
  return { temperature: Math.round(temperature), kind }
}

export async function fetchCurrentWeather(location: WeatherCoordinates, signal: AbortSignal) {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(location.latitude),
    longitude: String(location.longitude),
    current: 'temperature_2m,weather_code',
    temperature_unit: 'celsius',
    forecast_days: '1',
  }).toString()
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!response.ok) return null
  return parseCurrentWeather(await response.json())
}
