<script setup lang="ts">
import { RefreshCw } from '@lucide/vue'

const { preferences } = usePreferences()
const installed = ref(false)
const state = ref<'idle' | 'checking' | 'current' | 'failed' | 'blocked'>('idle')
const blocked = useUpdateGuard()
const build = useRuntimeConfig().app.buildId
const ja = computed(() => preferences.value.language === 'ja')
const label = computed(() => ja.value ? 'アプリを更新' : 'Update app')
const message = computed(() => ({
  idle: '',
  checking: ja.value ? '最新版を確認中…' : 'Checking for updates…',
  current: ja.value ? '最新版です' : 'Up to date',
  failed: ja.value ? '更新できませんでした。通信を確認してください。' : 'Update failed. Check your connection.',
  blocked: ja.value ? '編集中の内容を保存してから更新してください。' : 'Save your changes before updating.',
})[state.value])
let timer: number | undefined
onMounted(() => {
  const ios = navigator as Navigator & { standalone?: boolean }
  installed.value = /iPhone|iPod/.test(navigator.userAgent)
    && (ios.standalone === true || matchMedia('(display-mode: standalone)').matches)
})
onBeforeUnmount(() => window.clearTimeout(timer))

function canReload() {
  return !blocked.value && !document.querySelector('dialog[open]')
}

async function activated(registration: ServiceWorkerRegistration) {
  const worker = registration.installing ?? registration.waiting ?? registration.active
  if (!worker) throw new Error('No worker')
  if (worker.state === 'activated' && navigator.serviceWorker.controller === worker) return worker
  return new Promise<ServiceWorker>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 18000)
    function finish(success: boolean) {
      window.clearTimeout(timeout)
      worker!.removeEventListener('statechange', check)
      navigator.serviceWorker.removeEventListener('controllerchange', check)
      if (success) resolve(worker!)
      else reject(new Error('Worker activation failed'))
    }
    function check() {
      if (worker!.state === 'redundant') finish(false)
      if (worker!.state === 'activated' && navigator.serviceWorker.controller === worker) finish(true)
    }
    worker.addEventListener('statechange', check)
    navigator.serviceWorker.addEventListener('controllerchange', check)
    check()
  })
}

function checkVersion(worker: ServiceWorker) {
  return new Promise<string>((resolve, reject) => {
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => {
      channel.port1.close()
      reject(new Error('Update timeout'))
    }, 18000)
    channel.port1.onmessage = event => {
      window.clearTimeout(timeout)
      channel.port1.close()
      resolve(event.data)
    }
    worker.postMessage({ type: 'check-update', buildId: build }, [channel.port2])
  })
}

async function update() {
  if (state.value === 'checking') return
  window.clearTimeout(timer)
  state.value = 'checking'
  try {
    if (!canReload()) state.value = 'blocked'
    else {
      if (!navigator.onLine || !navigator.serviceWorker) throw new Error('Unavailable')
      const registration = await navigator.serviceWorker.register('/offline-workspace.js', { updateViaCache: 'none' })
      await registration.update()
      const worker = await activated(registration)
      const result = await checkVersion(worker)
      if (result === 'current') state.value = 'current'
      else if (result !== 'updated' || navigator.serviceWorker.controller !== worker) throw new Error('Update unavailable')
      else if (!canReload()) state.value = 'blocked'
      else {
        location.reload()
        return
      }
    }
  } catch { state.value = 'failed' }
  timer = window.setTimeout(() => { state.value = 'idle' }, 4000)
}
</script>

<template>
  <div v-if="installed" class="app-update">
    <button type="button" class="round-control" :aria-label="label" :title="label"
      :disabled="state === 'checking'" @click="update">
      <RefreshCw aria-hidden="true" />
    </button>
    <span v-if="message" class="app-update-status" role="status" :data-update="state">{{ message }}</span>
  </div>
</template>
