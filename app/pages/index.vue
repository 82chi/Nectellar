<script setup lang="ts">
import '../assets/css/desktop-home.css'
const desktop = ref(false)
let media: MediaQueryList | undefined
function updateLayout() { desktop.value = media?.matches ?? false }
onMounted(() => {
  media = window.matchMedia('(min-width: 640px) and (pointer: fine)')
  updateLayout()
  media.addEventListener('change', updateLayout)
})
onBeforeUnmount(() => media?.removeEventListener('change', updateLayout))
</script>

<template>
  <main id="main-content" class="home" :class="{ 'desktop-home': desktop }" tabindex="-1">
    <HeavyMellow v-if="!desktop" />
    <RushSection :launcher="desktop" />
    <div v-if="desktop" class="desktop-workspace">
      <DesktopOrbit />
      <DesktopShredder />
    </div>
  </main>
</template>
