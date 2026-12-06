<script setup lang="ts">
const { preferences, t } = usePreferences()
const route = useRoute()
const syncWorkspace = import.meta.dev && String(useRuntimeConfig().public.syncWorkspace) === 'true'
const workspaceView = useState('sync-workspace-view-epoch', () => 0)

useHead(() => ({
  htmlAttrs: { lang: preferences.value.language, 'data-theme': preferences.value.theme },
  link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
}))
</script>

<template>
  <a class="skip-link" href="#main-content">{{ t('skipToContent') }}</a>
  <AppHeader v-if="!route.meta.authPreview" />
  <NuxtPage :key="workspaceView" />
  <SyncWorkspaceStatus v-if="syncWorkspace && !route.meta.authPreview" />
</template>
