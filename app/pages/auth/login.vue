<script setup lang="ts">
import { authPreviewMessages } from '../../i18n/auth-preview'

definePageMeta({ authPreview: true })

const { preferences } = usePreferences()
const copy = computed(() => authPreviewMessages[preferences.value.language])
const route = useRoute()
const session = ref<{ user: { id: string } | null }>()
const authError = computed(() => session.value && route.query.error === 'oauth')
const enrollmentPending = computed(() => session.value && route.query.enrollment === 'pending')
if (import.meta.dev) {
  onMounted(async () => {
    session.value = await $fetch<typeof session.value>('/api/dev/auth/session').catch(() => undefined)
  })
}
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
        <form v-if="session" method="post" :action="session.user ? '/api/dev/auth/logout' : '/api/dev/auth/start'">
          <button class="auth-google" type="submit">
            <span v-if="!session.user" class="auth-google-icon"><img src="/google-g.png" width="20" height="20" alt=""></span>
            {{ session.user ? copy.logout : copy.google }}
          </button>
        </form>
        <button v-else class="auth-google" type="button" disabled aria-describedby="auth-login-preview">
          <span class="auth-google-icon"><img src="/google-g.png" width="20" height="20" alt=""></span>
          {{ copy.google }}
        </button>
        <p v-if="enrollmentPending" class="auth-preview-note" role="status">{{ copy.enrollmentPending }}</p>
        <p v-if="authError" class="auth-preview-note" role="alert">{{ copy.oauthError }}</p>
        <p v-if="!session" id="auth-login-preview" class="auth-preview-note">{{ copy.loginPreview }}</p>
        <NuxtLink to="/auth/profile" class="auth-preview-link">{{ copy.profilePreviewLink }}</NuxtLink>
      </div>
    </div>
  </AuthPreviewShell>
</template>
