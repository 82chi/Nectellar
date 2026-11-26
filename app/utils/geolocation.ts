import { isWeatherCoordinates } from '../data/preferences.ts'
import type { WeatherCoordinates } from '../data/preferences.ts'

export type LocationIssue = 'weatherLocationDenied' | 'weatherLocationTimeout' | 'weatherLocationUnavailable'
  | 'weatherLocationUnsupported' | 'weatherLocationInvalid'

type LocationResult = { coordinates: WeatherCoordinates } | { issue: LocationIssue }

export function requestWeatherPosition(geolocation?: Pick<Geolocation, 'getCurrentPosition'>): Promise<LocationResult> {
  if (!geolocation) return Promise.resolve({ issue: 'weatherLocationUnsupported' })

  return new Promise(resolve => {
    try {
      geolocation.getCurrentPosition(
        ({ coords: { latitude, longitude } }) => {
          const coordinates = { latitude, longitude }
          resolve(isWeatherCoordinates(coordinates) ? { coordinates } : { issue: 'weatherLocationInvalid' })
        },
        ({ code }) => {
          resolve({ issue: code === 1 ? 'weatherLocationDenied' : code === 3 ? 'weatherLocationTimeout' : 'weatherLocationUnavailable' })
        },
        { enableHighAccuracy: false, maximumAge: 0, timeout: 10_000 },
      )
    } catch {
      resolve({ issue: 'weatherLocationUnavailable' })
    }
  })
}
