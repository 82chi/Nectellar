<script setup lang="ts">
import { isWeatherLocation } from '../data/preferences'
import { SyncRequestError } from '../data/sync'
import { readAccountOwner } from '../composables/useAccountSession'
import type { useWeather } from '../composables/useWeather'

const { weather } = defineProps<{ weather: ReturnType<typeof useWeather> }>()
const { mode, locating, locationStatus, weatherIssue, useCurrentLocation, useManualLocation, retryWeather } = weather

const { preferences, save, t } = usePreferences()
const dialog = useTemplateRef('dialog')
const showAccount = useAccountEnabled()
const { suspended, signOut } = useAccountSession()
const workspaceView = useState('sync-workspace-view-epoch', () => 0)
const account = ref<'checking' | 'signed-in' | 'signed-out' | 'unavailable'>('checking')
const loggingOut = ref(false)
const logoutUnconfirmed = ref(false)
let accountCheck = 0
const name = ref('')
const latitude = ref('')
const longitude = ref('')
const error = ref<'invalidLocation' | 'preferencesError' | null>(null)

function resetWeatherForm() {
  const location = preferences.value.weatherLocation
  name.value = location?.name ?? ''
  latitude.value = location ? String(location.latitude) : ''
  longitude.value = location ? String(location.longitude) : ''
  error.value = null
}

async function checkAccount() {
  const check = ++accountCheck
  if (suspended.value) {
    account.value = 'signed-out'
    return
  }
  account.value = 'checking'
  try {
    const owner = await readAccountOwner()
    if (check === accountCheck && !suspended.value) account.value = owner ? 'signed-in' : 'signed-out'
  } catch (failure) {
    if (check === accountCheck && !suspended.value) {
      account.value = failure instanceof SyncRequestError && [401, 403].includes(failure.status)
        ? 'signed-out' : 'unavailable'
    }
  }
}

function show() {
  resetWeatherForm()
  dialog.value?.showModal()
  if (showAccount) void checkAccount()
}

async function logout() {
  if (loggingOut.value) return
  loggingOut.value = true
  logoutUnconfirmed.value = false
  try {
    await signOut()
  } catch {
    logoutUnconfirmed.value = true
  } finally {
    loggingOut.value = false
  }
}

watch(suspended, value => {
  if (!value) return
  accountCheck++
  account.value = 'signed-out'
}, { flush: 'sync' })
watch(workspaceView, () => { if (dialog.value?.open) resetWeatherForm() })

function checkVisibleAccount() {
  if (dialog.value?.open && !document.hidden) void checkAccount()
}

if (showAccount) {
  onMounted(() => document.addEventListener('visibilitychange', checkVisibleAccount))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', checkVisibleAccount))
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
    <div class="settings-form">
      <h2 id="settings-heading">{{ t('settings') }}</h2>
      <form class="weather-settings" @submit.prevent="submit">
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
      <a href="/backup" class="text-control settings-account-action">{{ t('deviceBackup') }}</a>
      <section v-if="showAccount" class="settings-account" aria-labelledby="settings-account-heading">
        <h3 id="settings-account-heading">{{ t('account') }}</h3>
        <p v-if="loggingOut" class="settings-hint" role="status">{{ t('accountSigningOut') }}</p>
        <p v-else-if="account === 'checking'" class="settings-hint" role="status">{{ t('accountChecking') }}</p>
        <p v-else-if="account === 'signed-in'" class="settings-hint" role="status">{{ t('accountSignedIn') }}</p>
        <p v-else-if="account === 'unavailable'" class="settings-hint">{{ t('accountUnavailable') }}</p>
        <p v-if="logoutUnconfirmed" class="form-error" role="alert">{{ t('accountLogoutUnconfirmed') }}</p>
        <NuxtLink v-if="(account === 'signed-out' || account === 'unavailable') && !loggingOut && !logoutUnconfirmed" class="text-control settings-account-action" to="/auth/login">
          {{ t('accountSignIn') }}
        </NuxtLink>
        <button
          v-if="account === 'signed-in' || loggingOut || logoutUnconfirmed"
          type="button"
          class="text-control settings-account-action settings-logout"
          :disabled="loggingOut"
          @click="logout"
        >{{ t('accountSignOut') }}</button>
      </section>
    </div>
  </dialog>
</template>
