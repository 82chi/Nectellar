<script setup lang="ts">
const { preferences, t } = usePreferences()

useHead(() => ({
  htmlAttrs: { lang: preferences.value.language, 'data-theme': preferences.value.theme },
  link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
}))
</script>

<template>
  <a class="skip-link" href="#main-content">{{ t('skipToContent') }}</a>
  <AppHeader />
  <NuxtPage />
</template>
