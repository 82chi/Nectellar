<script setup lang="ts">
import { authPreviewMessages } from '../../i18n/auth-preview'

definePageMeta({ authPreview: true })

const { preferences } = usePreferences()
const copy = computed(() => authPreviewMessages[preferences.value.language])
useHead(() => ({ title: copy.value.login + ' · Nectellar' }))
</script>

<template>
  <AuthPreviewShell back-to="/" :back-label="copy.home" :language="preferences.language" login>
    <div class="auth-login">
      <div class="auth-login-brand">
        <img src="/nectellar-logo-07.svg" width="114" height="132" alt="">
        <h1>Nectellar</h1>
      </div>

      <div class="auth-login-actions">
        <button class="auth-google" type="button" disabled aria-describedby="auth-login-preview">
          <span class="auth-google-icon"><img src="/google-g.png" width="20" height="20" alt=""></span>
          {{ copy.google }}
        </button>
        <p id="auth-login-preview" class="auth-preview-note">{{ copy.loginPreview }}</p>
        <NuxtLink to="/auth/profile" class="auth-preview-link">{{ copy.profilePreviewLink }}</NuxtLink>
      </div>
    </div>
  </AuthPreviewShell>
</template>
