<script setup lang="ts">
import { LockKeyhole } from '@lucide/vue'
import { authPreviewMessages } from '../../i18n/auth-preview'

definePageMeta({ authPreview: true })

const { preferences } = usePreferences()
const language = ref(preferences.value.language)
const copy = computed(() => authPreviewMessages[language.value])
useHead(() => ({ title: copy.value.profile + ' · Nectellar' }))
</script>

<template>
  <AuthPreviewShell back-to="/auth/login" :back-label="copy.back" :language="language">
    <div class="auth-profile">
      <div class="auth-profile-heading">
        <img src="/nectellar-logo-07.svg" width="52" height="60" alt="">
        <h1>{{ copy.profile }}</h1>
      </div>

      <form class="auth-profile-form" autocomplete="off" @submit.prevent>
        <div class="auth-profile-fields">
          <label class="auth-field">
            {{ copy.displayName }}
            <input type="text" autocomplete="off">
          </label>

          <label class="auth-field">
            {{ copy.email }}
            <span class="auth-email">
              <input type="email" readonly>
              <LockKeyhole aria-hidden="true" />
            </span>
          </label>

          <fieldset class="auth-languages">
            <legend>{{ copy.language }}</legend>
            <div class="auth-language-options">
              <label lang="ja">
                <input v-model="language" class="sr-only" type="radio" value="ja" name="preview-language">
                JP（日本語）
              </label>
              <label lang="en">
                <input v-model="language" class="sr-only" type="radio" value="en" name="preview-language">
                EN (English)
              </label>
            </div>
          </fieldset>
        </div>

        <div class="auth-profile-actions">
          <button class="auth-continue" type="button" disabled aria-describedby="auth-profile-preview">{{ copy.continue }}</button>
          <p id="auth-profile-preview" class="auth-preview-note">{{ copy.profilePreview }}</p>
        </div>
      </form>
    </div>
  </AuthPreviewShell>
</template>
