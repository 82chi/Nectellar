<script setup lang="ts">
import { Globe2, Moon, Search, Settings, Sun, X } from '@lucide/vue'

const { preferences, save, saveError, t } = usePreferences()
const taskQuery = useState('shredder-query', () => '')
const route = useRoute()
const weather = useWeather()
const taskText = useShredderText()
const syncWorkspace = useCloudWorkspaceEnabled()
const searchTasks = computed(() => route.path === '/tasks')
const searchOpen = ref(false)
const searchButton = useTemplateRef('searchButton')
const searchInput = useTemplateRef('searchInput')
const settings = useTemplateRef('settings')

async function toggleSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) {
    taskQuery.value = ''
    searchButton.value?.focus()
    return
  }
  await nextTick()
  searchInput.value?.focus()
}

watch(() => route.path, () => {
  searchOpen.value = false
  taskQuery.value = ''
})

function switchLanguage() {
  save({ language: preferences.value.language === 'ja' ? 'en' : 'ja' })
}

function switchTheme() {
  save({ theme: preferences.value.theme === 'light' ? 'dark' : 'light' })
}
</script>

<template>
  <header class="app-header">
    <div class="header-content">
      <NuxtLink to="/" class="wordmark">
        <svg aria-hidden="true" viewBox="0 0 24 24" class="brand-mark" fill="currentColor">
          <path d="M12 0c1.5 7.9 4.1 10.5 12 12-7.9 1.5-10.5 4.1-12 12C10.5 16.1 7.9 13.5 0 12 7.9 10.5 10.5 7.9 12 0Z" />
        </svg>
        <span>Nectellar</span>
      </NuxtLink>

      <div class="header-actions">
        <SyncWorkspaceStatus v-if="syncWorkspace" />
        <button class="round-control language-control" type="button" :aria-label="t('changeLanguage')" @click="switchLanguage">
          <Globe2 aria-hidden="true" />
          {{ preferences.language === 'ja' ? 'JP' : 'EN' }}
        </button>
        <button class="round-control" type="button" :aria-label="t(preferences.theme === 'light' ? 'darkMode' : 'lightMode')" @click="switchTheme">
          <Moon v-if="preferences.theme === 'light'" aria-hidden="true" />
          <Sun v-else aria-hidden="true" />
        </button>
        <button
          v-if="searchTasks"
          ref="searchButton"
          class="round-control"
          type="button"
          :aria-label="searchOpen ? t('closeSearch') : taskText.t('searchLabel')"
          :aria-expanded="searchOpen"
          aria-controls="nectellar-search"
          @click="toggleSearch"
        >
          <X v-if="searchOpen" aria-hidden="true" />
          <Search v-else aria-hidden="true" />
        </button>
        <button class="round-control" type="button" :aria-label="t('settings')" aria-haspopup="dialog" @click="settings?.show()">
          <Settings aria-hidden="true" />
        </button>
      </div>

      <WeatherReadout :place="weather.place.value" :current="weather.current.value" />

      <div v-if="searchTasks" v-show="searchOpen" id="nectellar-search" class="search-field header-search" role="search">
        <Search aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="taskQuery"
          type="search"
          :aria-label="taskText.t('searchLabel')"
          :placeholder="taskText.t('searchPlaceholder')"
          @keydown.esc.stop="toggleSearch"
        >
      </div>

      <p v-if="saveError" class="header-error" role="alert">{{ t('preferencesError') }}</p>
    </div>
    <SettingsDialog ref="settings" :weather="weather" />
  </header>
</template>
