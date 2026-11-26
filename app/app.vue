<script setup lang="ts">
const { preferences, t } = usePreferences()
const route = useRoute()

useHead(() => ({
  htmlAttrs: { lang: preferences.value.language, 'data-theme': preferences.value.theme },
  link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
}))
</script>

<template>
  <a class="skip-link" href="#main-content">{{ t('skipToContent') }}</a>
  <AppHeader v-if="!route.meta.authPreview" />
  <NuxtPage />
</template>
