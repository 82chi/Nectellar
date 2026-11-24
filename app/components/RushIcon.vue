<script setup lang="ts">
import { ExternalLink, Monitor } from '@lucide/vue'
import { fetchRushIcon } from '../utils/rush-metadata'
const props = defineProps<{ url?: string; desktop?: boolean }>()
const image = ref('')
watch(() => props.url, async (url, _, cleanup) => {
  image.value = ''
  if (!url || !import.meta.client) return
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 4500)
  let objectUrl: string | undefined
  cleanup(() => {
    controller.abort()
    window.clearTimeout(timer)
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  })
  try {
    const blob = await fetchRushIcon(url, controller.signal)
    if (blob && !controller.signal.aborted) {
      objectUrl = URL.createObjectURL(blob)
      image.value = objectUrl
    }
  } catch {
    // Fall back to the local glyph when an icon is inaccessible.
  } finally {
    window.clearTimeout(timer)
  }
}, { immediate: true })
</script>

<template>
  <span class="rush-card-icon">
    <img v-if="image" :src="image" alt="" draggable="false" @error="image = ''">
    <Monitor v-else-if="desktop" aria-hidden="true" />
    <ExternalLink v-else aria-hidden="true" />
  </span>
</template>
