<script setup lang="ts">
import '../assets/css/desktop-home.css'
const desktop = ref(false)
const headerHeight = ref(0)
let headerObserver: ResizeObserver | undefined
let media: MediaQueryList | undefined
function updateLayout() { desktop.value = media?.matches ?? false }
onMounted(() => {
  media = window.matchMedia('(min-width: 640px) and (pointer: fine)')
  updateLayout()
  const header = document.querySelector('.app-header')
  if (header) {
    headerObserver = new ResizeObserver(() => { headerHeight.value = header.getBoundingClientRect().height })
    headerObserver.observe(header)
  }
  media.addEventListener('change', updateLayout)
})
onBeforeUnmount(() => {
  headerObserver?.disconnect()
  media?.removeEventListener('change', updateLayout)
})
</script>

<template>
  <main id="main-content" class="home" :class="{ 'desktop-home': desktop }"
    :style="desktop ? { '--header-height': headerHeight + 'px' } : undefined" tabindex="-1">
    <HeavyMellow v-if="!desktop" />
    <RushSection :launcher="desktop" />
    <div v-if="desktop" class="desktop-workspace">
      <DesktopOrbit />
      <DesktopShredder />
    </div>
  </main>
</template>
