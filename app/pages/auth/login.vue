<script setup lang="ts">
import { ArrowRight, Check } from '@lucide/vue'
import { accountApi } from '../../data/sync'
import { authPreviewMessages } from '../../i18n/auth-preview'

definePageMeta({ authPreview: true })

const { preferences } = usePreferences()
const copy = computed(() => authPreviewMessages[preferences.value.language])
const route = useRoute()
const { suspend } = useAccountSession()
const accountEnabled = useAccountEnabled()
const loginState = ref<'checking' | 'signed-in' | 'signed-out' | 'unavailable'>(
  accountEnabled ? 'checking' : 'unavailable',
)
const authError = computed(() => loginState.value === 'signed-out' && route.query.error === 'oauth')
const enrollmentPending = computed(() => import.meta.dev && loginState.value === 'signed-out' && route.query.enrollment === 'pending')

if (accountEnabled) {
  let sessionRequest: AbortController | undefined

  async function checkSession() {
    if (sessionRequest) return
    const request = new AbortController()
    sessionRequest = request
    loginState.value = 'checking'

    try {
      const response = await fetch(accountApi + '/session', { cache: 'no-store', signal: request.signal })
      if (response.status === 404) {
        loginState.value = 'unavailable'
        return
      }
      const session: { user?: { id?: string } | null } | null = response.ok ? await response.json() : null
      if (!request.signal.aborted) {
        loginState.value = typeof session?.user?.id === 'string' && session.user.id.trim()
          ? 'signed-in'
          : 'signed-out'
      }
    } catch {
      if (!request.signal.aborted) loginState.value = 'signed-out'
    } finally {
      sessionRequest = undefined
    }
  }

  function checkWhenVisible() {
    if (document.visibilityState === 'visible') void checkSession()
  }

  function checkAfterRestore(event: PageTransitionEvent) {
    if (event.persisted) void checkSession()
  }

  onMounted(() => {
    void checkSession()
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.addEventListener('pageshow', checkAfterRestore)
  })
  onBeforeUnmount(() => {
    sessionRequest?.abort()
    document.removeEventListener('visibilitychange', checkWhenVisible)
    window.removeEventListener('pageshow', checkAfterRestore)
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
        <template v-if="loginState === 'signed-in'">
          <p class="auth-signed-in" role="status">
            <span class="auth-signed-in-icon"><Check :size="18" aria-hidden="true" /></span>
            {{ copy.signedIn }}
          </p>
          <NuxtLink to="/" class="auth-open">
            {{ copy.openApp }}
            <ArrowRight :size="20" aria-hidden="true" />
          </NuxtLink>
          <form method="post" :action="accountApi + '/logout'" @submit="suspend">
            <button class="auth-google auth-logout" type="submit">{{ copy.logout }}</button>
          </form>
        </template>
        <p v-else-if="loginState === 'checking'" class="auth-preview-note auth-session-check" role="status">
          {{ copy.checkingSession }}
        </p>
        <form v-else-if="loginState === 'signed-out'" method="post" :action="accountApi + '/start'" @submit="suspend">
          <button class="auth-google" type="submit">
            <span class="auth-google-icon"><img src="/google-g.png" width="20" height="20" alt=""></span>
            {{ copy.google }}
          </button>
        </form>
        <button v-else class="auth-google" type="button" disabled aria-describedby="auth-login-preview">
          <span class="auth-google-icon"><img src="/google-g.png" width="20" height="20" alt=""></span>
          {{ copy.google }}
        </button>
        <p v-if="enrollmentPending" class="auth-preview-note" role="status">{{ copy.enrollmentPending }}</p>
        <p v-if="authError" class="auth-preview-note" role="alert">{{ copy.oauthError }}</p>
        <p v-if="loginState === 'unavailable'" id="auth-login-preview" class="auth-preview-note">{{ copy.loginPreview }}</p>
        <NuxtLink to="/auth/profile" class="auth-preview-link">{{ copy.profilePreviewLink }}</NuxtLink>
      </div>
    </div>
  </AuthPreviewShell>
</template>
