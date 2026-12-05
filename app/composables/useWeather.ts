import { requestWeatherPosition } from '../utils/geolocation'
import type { LocationIssue } from '../utils/geolocation'
import { fetchCurrentWeather } from '../utils/weather'
import type { CurrentWeather } from '../utils/weather'
import type { WeatherCoordinates } from '../data/preferences'

const locationRefreshInterval = 5 * 60 * 1000

export function useWeather() {
  const { preferences, save, t } = usePreferences()
  const route = useRoute()
  const paused = ref(false)
  const mode = computed(() => paused.value ? 'manual' : preferences.value.weatherMode)
  const coordinates = shallowRef<WeatherCoordinates | null>(null)
  const locating = ref(false)
  const locationIssue = ref<LocationIssue | 'weatherPermissionNeeded' | 'preferencesError' | null>(null)
  const weatherIssue = ref<'weatherOffline' | 'weatherFetchError' | null>(null)
  const current = shallowRef<CurrentWeather | null>(null)
  const retry = ref(0)
  let permission: PermissionStatus | undefined
  let denied = false
  let disposed = false
  let request = 0
  let lastAttempt = -Infinity

  const automaticCoordinates = computed(() => mode.value === 'auto' ? coordinates.value : null)
  const target = computed(() => automaticCoordinates.value
    ?? (mode.value === 'manual' || locationIssue.value ? preferences.value.weatherLocation : null))
  const place = computed(() => automaticCoordinates.value ? t('currentLocation') : preferences.value.weatherLocation?.name ?? null)
  const locationStatus = computed(() => locating.value ? 'weatherLocating'
    : locationIssue.value ?? (automaticCoordinates.value ? 'weatherLocated' : null))

  function clearLocationRequest() {
    request++
    locating.value = false
    coordinates.value = null
  }

  async function locate(fromButton: boolean) {
    if (locating.value) return
    if (permission?.state === 'denied' || (denied && permission?.state !== 'granted')) {
      coordinates.value = null
      locationIssue.value = 'weatherLocationDenied'
      return
    }

    locating.value = true
    lastAttempt = Date.now()
    const pending = ++request
    const result = await requestWeatherPosition(navigator.geolocation)
    if (pending !== request) return

    locating.value = false
    if ('issue' in result) {
      if (result.issue === 'weatherLocationDenied') {
        denied = true
        coordinates.value = null
      }
      locationIssue.value = result.issue
      return
    }

    if (fromButton && mode.value !== 'auto' && !await save({ weatherMode: 'auto' })) {
      locationIssue.value = 'preferencesError'
      return
    }

    denied = false
    paused.value = false
    locationIssue.value = null
    coordinates.value = result.coordinates
  }

  function useCurrentLocation() {
    return locate(true)
  }

  async function useManualLocation(persist = true) {
    clearLocationRequest()
    locationIssue.value = null
    if (!persist || preferences.value.weatherMode === 'manual') return
    paused.value = true
    if (await save({ weatherMode: 'manual' })) paused.value = false
    else locationIssue.value = 'preferencesError'
  }

  function refreshLocation() {
    if (disposed || mode.value !== 'auto' || locating.value || document.hidden || route.path !== '/') return
    if (!navigator.geolocation) {
      locationIssue.value = 'weatherLocationUnsupported'
      return
    }
    if (permission?.state !== 'granted') {
      if (permission?.state === 'denied' || denied) {
        coordinates.value = null
        locationIssue.value = 'weatherLocationDenied'
      } else if (!coordinates.value) {
        locationIssue.value = 'weatherPermissionNeeded'
      }
      return
    }
    if (Date.now() - lastAttempt >= locationRefreshInterval) void locate(false)
  }

  function permissionChanged() {
    if (permission?.state === 'granted') {
      denied = false
      if (!locating.value) lastAttempt = -Infinity
    } else if (mode.value === 'auto') {
      clearLocationRequest()
      locationIssue.value = permission?.state === 'denied' ? 'weatherLocationDenied' : 'weatherPermissionNeeded'
    }
    refreshLocation()
  }

  function retryWeather() {
    retry.value++
  }

  function onOnline() {
    if (document.hidden) return
    if (weatherIssue.value) retryWeather()
    refreshLocation()
  }

  async function observePermission() {
    try {
      const status = await navigator.permissions?.query({ name: 'geolocation' })
      if (disposed) return
      permission = status
      permission?.addEventListener('change', permissionChanged)
    } catch {
      // Browsers without a readable permission can still use the button.
    }
    refreshLocation()
  }

  onMounted(() => {
    void observePermission()
    window.addEventListener('focus', refreshLocation)
    window.addEventListener('pageshow', refreshLocation)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', refreshLocation)
  })

  onBeforeUnmount(() => {
    disposed = true
    request++
    permission?.removeEventListener('change', permissionChanged)
    window.removeEventListener('focus', refreshLocation)
    window.removeEventListener('pageshow', refreshLocation)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', refreshLocation)
  })

  watch(() => route.path, refreshLocation)
  watch([target, retry], async ([next], _, onCleanup) => {
    current.value = null
    weatherIssue.value = null
    if (!next || !import.meta.client) return
    if (!navigator.onLine) {
      weatherIssue.value = 'weatherOffline'
      return
    }

    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      weatherIssue.value = 'weatherFetchError'
      controller.abort()
    }, 8_000)
    onCleanup(() => {
      controller.abort()
      window.clearTimeout(timeout)
    })

    try {
      const result = await fetchCurrentWeather(next, controller.signal)
      if (!controller.signal.aborted) {
        current.value = result
        if (!result) weatherIssue.value = 'weatherFetchError'
      }
    } catch {
      if (!controller.signal.aborted) weatherIssue.value = navigator.onLine ? 'weatherFetchError' : 'weatherOffline'
    } finally {
      window.clearTimeout(timeout)
    }
  }, { immediate: true })

  return { mode, place, current: readonly(current), locating: readonly(locating), locationStatus,
    weatherIssue: readonly(weatherIssue), useCurrentLocation, useManualLocation, retryWeather }
}
