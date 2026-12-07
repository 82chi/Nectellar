<script setup lang="ts">
import { captureDeviceBackup, compareDeviceBackups, decryptDeviceBackup, encryptDeviceBackup } from '../data/sync-backup'
import type { DeviceBackup, DeviceSource } from '../data/sync-backup'

definePageMeta({ authPreview: true })
const { preferences } = usePreferences()
const ja = computed(() => preferences.value.language === 'ja')
const label = ref('')
const container = ref<DeviceSource['container']>('desktop')
const passphrase = ref('')
const file = shallowRef<File>()
const primary = shallowRef<DeviceBackup>()
const inspected = shallowRef<DeviceBackup>()
const comparison = shallowRef<Awaited<ReturnType<typeof compareDeviceBackups>>>()
const busy = ref(false)
const error = ref(false)
const heading = computed(() => ja.value ? '端末バックアップ' : 'Device backups')

async function run(operation: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = false
  try {
    await operation()
  } catch {
    error.value = true
  } finally {
    passphrase.value = ''
    busy.value = false
  }
}

function download() {
  return run(async () => {
    const backup = await captureDeviceBackup(
      { label: label.value.trim(), origin: window.location.origin, container: container.value },
      window.indexedDB, window.localStorage,
    )
    const encrypted = await encryptDeviceBackup(backup, passphrase.value)
    const url = URL.createObjectURL(new Blob([JSON.stringify(encrypted)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'nectellar-' + backup.exportId + '.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    inspected.value = backup
    comparison.value = undefined
  })
}

function inspect(useAsPrimary: boolean) {
  return run(async () => {
    if (!file.value) return
    const backup = await decryptDeviceBackup(JSON.parse(await file.value.text()), passphrase.value)
    comparison.value = !useAsPrimary && primary.value ? await compareDeviceBackups(primary.value, backup) : undefined
    if (useAsPrimary) primary.value = backup
    inspected.value = backup
  })
}

function selectFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0]
}
</script>

<template>
  <AuthPreviewShell back-to="/" reload-back :back-label="ja ? 'ホームへ戻る' : 'Back to Home'" :language="preferences.language">
    <section class="device-backup">
      <h1>{{ heading }}</h1>
      <p>{{ ja ? '現在開いているアプリの保存データを暗号化して、この端末に保存します。' : 'Save an encrypted backup of data in this browser or Home Screen app.' }}</p>
      <label class="auth-field">{{ ja ? '端末名' : 'Device label' }} <input v-model="label"></label>
      <label class="auth-field">
        {{ ja ? '保存領域' : 'Storage container' }}
        <select v-model="container">
          <option value="desktop">PC</option>
          <option value="safari">iPhone Safari</option>
          <option value="standalone">{{ ja ? 'iPhone ホーム画面アプリ' : 'iPhone Home Screen app' }}</option>
        </select>
      </label>
      <label class="auth-field">
        {{ ja ? '暗号化パスフレーズ' : 'Backup passphrase' }}
        <input v-model="passphrase" type="password" autocomplete="new-password">
      </label>
      <button class="text-control" type="button" :disabled="busy || !label.trim() || passphrase.length < 12" @click="download">
        {{ ja ? '暗号化バックアップを保存' : 'Download encrypted backup' }}
      </button>
      <input type="file" accept=".json,application/json" :aria-label="ja ? 'バックアップファイル' : 'Backup file'" @change="selectFile">
      <button class="text-control" type="button" :disabled="busy || !file || !passphrase" @click="inspect(true)">
        {{ ja ? '開いて比較の基準にする' : 'Open as comparison baseline' }}
      </button>
      <button class="text-control" type="button" :disabled="busy || !file || !primary || !passphrase" @click="inspect(false)">
        {{ ja ? '基準と比較' : 'Compare with baseline' }}
      </button>
      <p v-if="error" role="alert">{{ ja ? 'バックアップの処理に失敗しました。' : 'Could not process the backup.' }}</p>
      <output v-if="inspected">
        <strong>{{ inspected.source.label }}</strong>
        <p v-if="inspected.originalDatabase === 'absent'">{{ ja ? 'この保存領域に予定・タスク・Rushのデータベースはありません。' : 'No ORBiT, Shredder, or Rush database exists in this storage container.' }}</p>
        <ul>
          <li v-for="(count, key) in inspected.counts" :key="key">{{ key }} · {{ count }}</li>
        </ul>
        <pre v-if="comparison">{{ JSON.stringify(comparison, null, 2) }}</pre>
      </output>
    </section>
  </AuthPreviewShell>
</template>

<style scoped>
.device-backup { display: grid; align-content: start; gap: .75rem; min-width: 0; margin-block-start: 1rem; }
.device-backup input { min-width: 0; max-width: 100%; }
.device-backup pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
