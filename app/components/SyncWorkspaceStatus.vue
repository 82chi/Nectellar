<script setup lang="ts">
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, RefreshCw } from '@lucide/vue'
import { getSyncWorkspace } from '../data/sync-workspace'
import type { PendingMutation, SyncState } from '../data/sync'

const { preferences } = usePreferences()
const route = useRoute()
const state = useState<SyncState | null>('sync-workspace-state', () => null)
const status = useState('sync-workspace-status', () => 'checking')
const retry = useState('sync-workspace-retry', () => 0)
const failed = ref(false)
const pending = computed(() => state.value?.pending ?? [])
const ja = computed(() => preferences.value.language === 'ja')
const expanded = ref(false)
const menu = useTemplateRef('menu')
const trigger = useTemplateRef('trigger')
const online = ref(true)
const mode = computed(() => {
  if (status.value === 'record-conflict' || status.value === 'denied' || pending.value.some(edit => edit.blocked)) return 'attention'
  if (pending.value.length) return 'pending'
  if (!online.value || status.value === 'offline') return 'offline'
  return status.value === 'ready' ? 'ready' : 'checking'
})
const icons = { attention: CloudAlert, pending: CloudUpload, offline: CloudOff, ready: CloudCheck, checking: RefreshCw }

function close() {
  if (menu.value) menu.value.open = false
}
function dismiss(event: Event) {
  if (!menu.value?.contains(event.target as Node)) close()
}
function updateNetwork() {
  online.value = navigator.onLine
}
watch(() => route.path, close)
onMounted(() => {
  updateNetwork()
  window.addEventListener('offline', updateNetwork)
  window.addEventListener('online', updateNetwork)
  document.addEventListener('pointerdown', dismiss)
  document.addEventListener('focusin', dismiss)
})
onBeforeUnmount(() => {
  window.removeEventListener('offline', updateNetwork)
  window.removeEventListener('online', updateNetwork)
  document.removeEventListener('pointerdown', dismiss)
  document.removeEventListener('focusin', dismiss)
})

const label = computed(() => {
  if(status.value==='record-conflict') return ja.value ? '予定・タスクの差分を端末に保持中' : 'Calendar or task differences kept on device'
  if (status.value === 'denied') {
    const message = ja.value ? '同期には再ログインが必要' : 'Sign in again to sync'
    if (!pending.value.length) return message
    return message + (ja.value ? ' · 未送信 ' + pending.value.length + ' 件' : ' · ' + pending.value.length + ' pending')
  }
  if (pending.value.some(edit => edit.blocked)) return ja.value ? '同期に確認が必要' : 'Sync needs attention'
  if (pending.value.length) return ja.value ? `未送信 ${pending.value.length} 件` : `${pending.value.length} pending`
  if (mode.value === 'ready') return ja.value ? '同期済み' : 'Sync up to date'
  if (mode.value === 'offline') {
    return state.value?.snapshot
      ? (ja.value ? 'オフライン · 端末のデータを表示中' : 'Offline · showing device data')
      : (ja.value ? '未取得 · 接続後に同期' : 'Not downloaded · waiting for connection')
  }
  return ja.value ? '同期先に接続中' : 'Connecting to sync'
})

async function keepServer(edit: PendingMutation) {
  const workspace = getSyncWorkspace()
  if (!workspace) return
  failed.value = false
  try {
    await workspace.readState()
    const local = await workspace.resolve(edit.requestId)
    if (getSyncWorkspace() !== workspace) return
    state.value = local
    retry.value++
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <details ref="menu" class="sync-workspace-status" @toggle="expanded = !!menu?.open" @keydown.esc.stop="close(); trigger?.focus()">
    <summary ref="trigger" class="round-control" :data-sync="mode" :title="label">
      <component :is="icons[mode]" aria-hidden="true" />
      <span class="sr-only" role="status">{{ label }}</span>
    </summary>
    <div v-if="expanded" class="sync-panel">
      <p class="font-semibold">{{ label }}</p>
      <button type="button" class="text-control" @click="retry++">{{ ja ? '再確認' : 'Check again' }}</button>
      <NuxtLink v-if="status === 'denied'" to="/auth/login">{{ ja ? 'ログイン' : 'Sign in' }}</NuxtLink>
      <p v-if="failed" role="alert">{{ ja ? '変更を保存できませんでした' : 'Could not save your choice' }}</p>
      <details v-for="edit in pending" :key="edit.requestId">
        <summary>{{ edit.operation }}</summary>
        <p>{{ ja ? '未送信の内容' : 'Pending edit' }}</p>
        <pre>{{ JSON.stringify(edit.payload, null, 2) }}</pre>
        <template v-if="edit.blocked">
          <p>{{ ja ? 'サーバーの現在値' : 'Current server value' }}</p>
          <pre>{{ JSON.stringify(state?.snapshot?.data.rush ?? null, null, 2) }}</pre>
          <button type="button" class="text-control" @click="keepServer(edit)">
            {{ ja ? '未送信の編集を破棄してサーバーの内容を保持' : 'Discard pending edit and keep server value' }}
          </button>
        </template>
      </details>
    </div>
  </details>
</template>

<style scoped>
.sync-workspace-status > summary {
  cursor: pointer;
  list-style: none;
  color: var(--muted);
}
.sync-workspace-status > summary::-webkit-details-marker { display: none; }
.sync-workspace-status > summary svg { width: 1.42rem; height: 1.42rem; }
.sync-workspace-status > [data-sync="ready"] {
  color: light-dark(#287b40, #8ddca1);
  background: light-dark(#edf8ef, #1d3528);
  border-color: light-dark(#b6d8bf, #41674b);
}
.sync-workspace-status > [data-sync="pending"] { color: light-dark(#ad550b, #ffc178); }
.sync-workspace-status > [data-sync="attention"] { color: var(--error); }
.sync-workspace-status > summary:hover { border-color: currentColor; }
@media (prefers-reduced-motion: no-preference) {
  [data-sync="checking"] svg { animation: spin 2s linear infinite; }
}
@keyframes spin { to { transform: rotate(360deg); } }
.sync-panel {
  position: absolute;
  inset-inline-end: 0;
  top: calc(100% + .5rem);
  width: min(20rem, calc(100vw - 2rem - env(safe-area-inset-left) - env(safe-area-inset-right)));
  max-height: 60dvh;
  overflow: auto;
  overscroll-behavior: contain;
  padding: .85rem 1rem;
  border: 1px solid var(--line);
  border-radius: .85rem;
  background: var(--surface-raised);
  box-shadow: var(--shadow);
  font-size: .875rem;
}
.sync-panel pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
