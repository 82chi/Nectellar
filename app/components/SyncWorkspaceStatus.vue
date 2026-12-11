<script setup lang="ts">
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
const label = computed(() => {
  if (status.value === 'denied') {
    const message = ja.value ? '同期には再ログインが必要' : 'Sign in again to sync'
    if (!pending.value.length) return message
    return message + (ja.value ? ' · 未送信 ' + pending.value.length + ' 件' : ' · ' + pending.value.length + ' pending')
  }
  if (pending.value.some(edit => edit.blocked)) return ja.value ? '同期に確認が必要' : 'Sync needs attention'
  if (pending.value.length) return ja.value ? `未送信 ${pending.value.length} 件` : `${pending.value.length} pending`
  if (status.value === 'ready') return ja.value ? '同期済み' : 'Sync up to date'
  if (status.value === 'offline' || (import.meta.client && !navigator.onLine)) {
    return state.value?.snapshot
      ? (ja.value ? 'オフライン · 端末のデータを表示中' : 'Offline · showing device data')
      : (ja.value ? '未取得 · 接続後に同期' : 'Not downloaded · waiting for connection')
  }
  return ja.value ? '同期先に接続中' : 'Connecting to sync'
})

function serverValue(edit: PendingMutation) {
  const data = state.value?.snapshot?.data
  const id = edit.payload.id
  if (edit.operation.startsWith('orbit.')) return data?.orbit?.events.find(record => record.id === id)
  if (edit.operation.startsWith('task.')) return data?.shredder?.tasks.find(record => record.id === id)
  if (edit.operation === 'rush.replace') return data?.rush
  if (edit.operation === 'preference.language') return data?.language
  if (edit.operation === 'preference.theme') return data?.theme
  return data?.weather
}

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
  <details class="sync-workspace-status" :class="{ 'sync-workspace-status--tasks': route.path === '/tasks' }">
    <summary><span role="status">{{ label }}</span></summary>
    <button type="button" class="text-control" @click="retry++">{{ ja ? '再確認' : 'Check again' }}</button>
    <NuxtLink v-if="status === 'denied'" to="/auth/login">{{ ja ? 'ログイン' : 'Sign in' }}</NuxtLink>
    <p v-if="failed" role="alert">{{ ja ? '変更を保存できませんでした' : 'Could not save your choice' }}</p>
    <details v-for="edit in pending" :key="edit.requestId">
      <summary>{{ edit.operation }}</summary>
      <p>{{ ja ? '未送信の内容' : 'Pending edit' }}</p>
      <pre>{{ JSON.stringify(edit.payload, null, 2) }}</pre>
      <template v-if="edit.blocked">
        <p>{{ ja ? 'サーバーの現在値' : 'Current server value' }}</p>
        <pre>{{ JSON.stringify(serverValue(edit) ?? null, null, 2) }}</pre>
        <button type="button" class="text-control" @click="keepServer(edit)">
          {{ ja ? '未送信の編集を破棄してサーバーの内容を保持' : 'Discard pending edit and keep server value' }}
        </button>
      </template>
    </details>
  </details>
</template>

<style scoped>
.sync-workspace-status {
  position: fixed;
  z-index: 11;
  inset-inline-end: max(.75rem, env(safe-area-inset-right));
  inset-block-end: max(.75rem, env(safe-area-inset-bottom));
  width: max-content;
  max-width: min(25rem, calc(100vw - 1.5rem));
  max-height: 40dvh;
  overflow: auto;
  padding: .5rem .8rem;
  border: 1px solid var(--line);
  border-radius: .85rem;
  background: var(--surface-raised);
  font-size: .8rem;
}
.sync-workspace-status--tasks { inset-block-end: calc(5.5rem + env(safe-area-inset-bottom)); }
.sync-workspace-status pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
