<script setup lang="ts">
import { isWeatherLocation } from '../data/preferences'
import type { useWeather } from '../composables/useWeather'

const { weather } = defineProps<{ weather: ReturnType<typeof useWeather> }>()
const { mode, locating, locationStatus, weatherIssue, useCurrentLocation, useManualLocation, retryWeather } = weather

const { preferences, save, t } = usePreferences()
const dialog = useTemplateRef('dialog')
const name = ref('')
const latitude = ref('')
const longitude = ref('')
const error = ref<'invalidLocation' | 'preferencesError' | null>(null)

function show() {
  const location = preferences.value.weatherLocation
  name.value = location?.name ?? ''
  latitude.value = location ? String(location.latitude) : ''
  longitude.value = location ? String(location.longitude) : ''
  error.value = null
  dialog.value?.showModal()
}

function chooseCurrent() {
  error.value = null
  void useCurrentLocation()
}

function chooseManual() {
  error.value = null
  useManualLocation()
}

async function submit() {
  if (mode.value !== 'manual' || locating.value) return
  error.value = null
  const label = name.value.trim()
  const lat = latitude.value.trim()
  const lon = longitude.value.trim()
  const empty = !label && !lat && !lon
  const location = empty ? null : { name: label, latitude: Number(lat), longitude: Number(lon) }
  if (!empty && (!lat || !lon || !isWeatherLocation(location))) {
    error.value = 'invalidLocation'
    return
  }
  if (await save({ weatherLocation: location, weatherMode: 'manual' })) {
    await useManualLocation(false)
    dialog.value?.close()
  } else {
    error.value = 'preferencesError'
  }
}

defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="settings-dialog" aria-labelledby="settings-heading">
    <form class="settings-form weather-settings" @submit.prevent="submit">
      <h2 id="settings-heading">{{ t('settings') }}</h2>
      <fieldset>
        <legend>{{ t('weatherLocation') }}</legend>
        <div class="weather-mode-options">
          <button type="button" class="text-control" :aria-pressed="mode === 'auto'" :disabled="locating" @click="chooseCurrent">
            {{ t('weatherUseCurrent') }}
          </button>
          <button type="button" class="text-control" :aria-pressed="mode === 'manual'" @click="chooseManual">
            {{ t('weatherUseManual') }}
          </button>
        </div>
        <p v-if="locationStatus" class="settings-hint" role="status">{{ t(locationStatus) }}</p>
        <p v-if="mode === 'auto'" class="settings-hint">{{ t('weatherAutomaticHint') }}</p>
        <template v-else>
          <p class="settings-hint">{{ t('weatherLocationHint') }}</p>
          <label>
            {{ t('placeName') }}
            <input v-model="name" name="weather-name" maxlength="60" autocomplete="off">
          </label>
          <div class="coordinate-fields">
            <label>
              {{ t('latitude') }}
              <input v-model="latitude" name="latitude" inputmode="decimal" autocomplete="off">
            </label>
            <label>
              {{ t('longitude') }}
              <input v-model="longitude" name="longitude" inputmode="decimal" autocomplete="off">
            </label>
          </div>
        </template>
        <div v-if="weatherIssue" class="weather-retry">
          <p class="settings-hint" role="status">{{ t(weatherIssue) }}</p>
          <button type="button" class="text-control" @click="retryWeather">{{ t('weatherRetry') }}</button>
        </div>
      </fieldset>
      <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
      <div class="dialog-actions">
        <button class="text-control" type="button" @click="dialog?.close()">{{ t(mode === 'manual' ? 'cancel' : 'closeSettings') }}</button>
        <button v-if="mode === 'manual'" class="primary-control" type="submit" :disabled="locating">{{ t('save') }}</button>
      </div>
    </form>
  </dialog>
</template>
