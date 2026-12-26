<script setup lang="ts">
import { loadRouteLocation } from 'vue-router'

const route = useRoute()
const router = useRouter()
const store = useShredder()
const { t } = useShredderText()
const { keyboardInset } = useShredderKeyboard()
const back = computed(() => route.query.from === 'history' ? '/tasks/history' : '/tasks')
const backLabel = computed(() => t(back.value === '/tasks/history' ? 'backHistory' : 'back'))
const task = computed(() => store.data.value.tasks.find(entry => entry.id === route.params.id))
useHead(() => ({ title: t('detail') + ' · Nectellar' }))

onMounted(() => {
  if (useCloudWorkspaceEnabled() && navigator.onLine !== false) {
    void loadRouteLocation(router.resolve(back.value)).catch(() => undefined)
  }
})
</script>

<template>
  <main id="main-content" class="home shredder-page shredder-detail-page" :style="{ '--shredder-keyboard-inset': keyboardInset + 'px' }" tabindex="-1">
    <NuxtLink class="shredder-back" :to="back">{{ backLabel }}</NuxtLink>
    <h1 class="shredder-page-title">{{ t('detail') }}</h1>
    <p v-if="store.status.value === 'loading'" class="shredder-message" role="status">{{ t('loading') }}</p>
    <p v-else-if="store.status.value === 'error'" class="shredder-message" role="alert">{{ t('loadError') }}</p>
    <p v-else-if="!task" class="shredder-message" role="status">{{ t('missing') }}</p>
    <section v-else-if="task.deletedAt" class="shredder-surface shredder-deleted">
      <h2>{{ task.title }}</h2><p>{{ t('deletedNote') }}</p>
    </section>
    <ShredderEditor v-else :key="task.id" :store="store" :task="task" :back="back" />
  </main>
</template>
