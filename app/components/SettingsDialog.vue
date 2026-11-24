<script setup lang="ts">
import { isWeatherLocation } from '../data/preferences'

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

function submit() {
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
  if (save({ weatherLocation: location })) dialog.value?.close()
  else error.value = 'preferencesError'
}

defineExpose({ show })
</script>

<template>
  <dialog ref="dialog" class="settings-dialog" aria-labelledby="settings-heading">
    <form class="settings-form" @submit.prevent="submit">
      <h2 id="settings-heading">{{ t('settings') }}</h2>
      <fieldset>
        <legend>{{ t('weatherLocation') }}</legend>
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
      </fieldset>
      <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
      <div class="dialog-actions">
        <button class="text-control" type="button" @click="dialog?.close()">{{ t('cancel') }}</button>
        <button class="primary-control" type="submit">{{ t('save') }}</button>
      </div>
    </form>
  </dialog>
</template>
