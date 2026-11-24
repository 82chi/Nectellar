import { fetchCurrentWeather } from '../utils/weather'
import type { CurrentWeather } from '../utils/weather'

export function useWeather() {
  const { preferences } = usePreferences()
  const location = computed(() => preferences.value.weatherLocation)
  const current = ref<CurrentWeather | null>(null)

  watch(location, async (next, _, onCleanup) => {
    current.value = null
    if (!next || !import.meta.client) return

    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 8000)
    onCleanup(() => {
      controller.abort()
      window.clearTimeout(timeout)
    })

    try {
      const result = await fetchCurrentWeather(next, controller.signal)
      if (!controller.signal.aborted) current.value = result
    } catch {
      // There is no weather display until a valid response is available.
    } finally {
      window.clearTimeout(timeout)
    }
  }, { immediate: true })

  return { location, current: readonly(current) }
}
