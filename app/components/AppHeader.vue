<script setup lang="ts">
import { Globe2, Moon, Search, Settings, Sun, X } from '@lucide/vue'

const { preferences, save, saveError, t } = usePreferences()
const rushQuery = useState('rush-query', () => '')
const shredderQuery = useState('shredder-query', () => '')
const route = useRoute()
const taskText = useShredderText()
const searchTasks = computed(() => route.path === '/tasks')
const canSearch = computed(() => route.path === '/' || searchTasks.value)
const query = computed({
  get: () => searchTasks.value ? shredderQuery.value : rushQuery.value,
  set: (value: string) => {
    if (searchTasks.value) shredderQuery.value = value
    else rushQuery.value = value
  },
})
const searchOpen = ref(false)
const searchButton = useTemplateRef('searchButton')
const searchInput = useTemplateRef('searchInput')
const settings = useTemplateRef('settings')

async function toggleSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) {
    query.value = ''
    searchButton.value?.focus()
    return
  }
  await nextTick()
  searchInput.value?.focus()
}

watch(() => route.path, () => {
  searchOpen.value = false
  rushQuery.value = ''
  shredderQuery.value = ''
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

      <WeatherReadout />

      <div class="preference-actions">
        <button class="round-control language-control" type="button" :aria-label="t('changeLanguage')" @click="switchLanguage">
          <Globe2 aria-hidden="true" />
          {{ preferences.language === 'ja' ? 'JP' : 'EN' }}
        </button>
        <button class="round-control" type="button" :aria-label="t(preferences.theme === 'light' ? 'darkMode' : 'lightMode')" @click="switchTheme">
          <Moon v-if="preferences.theme === 'light'" aria-hidden="true" />
          <Sun v-else aria-hidden="true" />
        </button>
      </div>

      <div class="header-actions">
        <button
          v-if="canSearch"
          ref="searchButton"
          class="round-control"
          type="button"
          :aria-label="t(searchOpen ? 'closeSearch' : 'search')"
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

      <div v-show="searchOpen" id="nectellar-search" class="header-search" role="search">
        <Search aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          :aria-label="searchTasks ? taskText.t('searchLabel') : t('searchLabel')"
          :placeholder="searchTasks ? taskText.t('searchPlaceholder') : t('searchPlaceholder')"
          @keydown.esc.stop="toggleSearch"
        >
      </div>

      <p v-if="saveError" class="header-error" role="alert">{{ t('preferencesError') }}</p>
    </div>
    <SettingsDialog ref="settings" />
  </header>
</template>
