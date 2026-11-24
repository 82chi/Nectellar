<script setup lang="ts">
import type { RushEntry } from '../data/models'
import type { RushInput } from '../data/rush'
import type { RushLabel } from '../i18n/rush'
import { normalizeRushUrl } from '../utils/rush'
import { fetchRushMetadata } from '../utils/rush-metadata'

const props = defineProps<{
  entry?: RushEntry
  save: (input: RushInput) => Promise<RushLabel | null>
  remove: () => Promise<RushLabel | null>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = usePreferences()
const label = useRushText()
const dialog = useTemplateRef('editor')
const initial = props.entry
const draft = reactive<RushInput>({
  url: initial?.url ?? '', name: initial?.name ?? '',
  iconUrl: initial?.iconUrl ?? '', description: initial?.description ?? '',
})
let nameEdited = Boolean(initial?.name)
let iconEdited = Boolean(initial?.iconUrl)
const busy = ref(false)
const error = ref<RushLabel | null>(null)
const auto = ref<'idle' | 'loading' | 'unavailable'>('idle')
const previewIcon = computed(() => normalizeRushUrl(draft.iconUrl))

watch(() => draft.url, (value, _, cleanup) => {
  auto.value = 'idle'
  const url = normalizeRushUrl(value)
  if (!nameEdited) draft.name = url ? new URL(url).hostname : ''
  if (!iconEdited) draft.iconUrl = ''
  if (!url || url === initial?.url) return
  auto.value = 'loading'
  const controller = new AbortController()
  let current = true
  let timeout: number | undefined
  const debounce = window.setTimeout(async () => {
    timeout = window.setTimeout(() => controller.abort(), 4500)
    try {
      const metadata = await fetchRushMetadata(url, controller.signal)
      if (!current) return
      if (metadata?.name && !nameEdited) draft.name = metadata.name
      if (metadata?.iconUrl && !iconEdited) draft.iconUrl = metadata.iconUrl
      auto.value = metadata?.name || metadata?.iconUrl ? 'idle' : 'unavailable'
    } catch {
      if (current) auto.value = 'unavailable'
    } finally {
      window.clearTimeout(timeout)
    }
  }, 400)
  cleanup(() => {
    current = false
    controller.abort()
    window.clearTimeout(debounce)
    window.clearTimeout(timeout)
  })
})

onMounted(() => dialog.value?.showModal())

function close() {
  dialog.value?.close()
  emit('close')
}

async function submit(remove = false) {
  if (busy.value || (remove && !window.confirm(label('confirmRemove')))) return
  busy.value = true
  try {
    error.value = remove ? await props.remove() : await props.save({ ...draft })
    if (!error.value) close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog ref="editor" class="settings-dialog rush-editor" aria-labelledby="rush-editor-title" @cancel.prevent="!busy && close()">
    <form class="settings-form" @submit.prevent="submit()">
      <h2 id="rush-editor-title">{{ entry ? label('edit') : t('rushAdd') }}</h2>
      <fieldset :disabled="busy">
        <label>{{ label('url') }}<input v-model="draft.url" name="url" type="text" inputmode="url" autocomplete="off" autofocus></label>
        <p v-if="auto !== 'idle'" class="settings-hint" role="status">{{ label(auto === 'loading' ? 'fetching' : 'manual') }}</p>
        <label>{{ label('name') }}<input v-model="draft.name" name="name" maxlength="100" @input="nameEdited = true"></label>
        <label>{{ label('icon') }}<input v-model="draft.iconUrl" name="iconUrl" type="text" inputmode="url" autocomplete="off" @input="iconEdited = true"></label>
        <label>{{ label('description') }}<input v-model="draft.description" name="description" maxlength="160"></label>
      </fieldset>
      <div class="rush-preview" :aria-label="label('preview')">
        <RushIcon :url="previewIcon" :desktop="entry?.kind === 'desktopTool'" />
        <span>{{ draft.name.trim() || label('preview') }}</span>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ label(error) }}</p>
      <div class="dialog-actions">
        <button v-if="entry" type="button" class="text-control rush-delete" :disabled="busy" @click="submit(true)">{{ label('remove') }}</button>
        <button type="button" class="text-control" :disabled="busy" @click="close">{{ label('cancel') }}</button>
        <button type="submit" class="primary-control" :disabled="busy">{{ label('save') }}</button>
      </div>
    </form>
  </dialog>
</template>
