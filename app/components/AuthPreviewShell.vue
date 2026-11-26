<script setup lang="ts">
import { ChevronLeft } from '@lucide/vue'

const props = defineProps<{ backTo: string; backLabel: string; language: 'ja' | 'en'; login?: boolean }>()
useHead({ meta: [{ name: 'robots', content: 'noindex' }] })
</script>

<template>
  <main id="main-content" class="auth-preview" :class="{ 'auth-preview--login': props.login }" :lang="props.language" tabindex="-1">
    <div class="auth-frame">
      <NuxtLink :to="props.backTo" class="round-control auth-back" :aria-label="props.backLabel">
        <ChevronLeft aria-hidden="true" />
      </NuxtLink>
      <slot />
    </div>
  </main>
</template>
