<script setup lang="ts">
import { CalendarDays, Plus } from '@lucide/vue'
import { isDateKey } from '../utils/orbit-dates'
import type { TaskNotice } from '../composables/useShredder'
import type { ShredderTask } from '../data/models'

const props = defineProps<{
  ready: boolean
  add: (title: string, due: ShredderTask['due']) => Promise<TaskNotice | null>
}>()
const emit = defineEmits<{ space: [height: number] }>()
const { t, format } = useShredderText()
const title = ref('')
const due = ref<ShredderTask['due']>(null)
const draftDate = ref('')
const draftTime = ref('')
const dueError = ref(false)
const error = ref<TaskNotice | null>(null)
const saving = ref(false)
useUpdateGuard(computed(() => saving.value || !!title.value || !!due.value))
const { onCompositionStart, onCompositionEnd, onTitleKeydown, blocksTitleSubmit, keyboardInset } = useShredderKeyboard()
const dock = useTemplateRef('dock')
const dialog = useTemplateRef('dueDialog')
let observer: ResizeObserver | undefined

const dueLabel = computed(() => due.value
  ? t('due') + ' · ' + format(due.value.date, { dateStyle: 'long' }) + (due.value.time ? ' ' + due.value.time : '')
  : t('due'))

function measure() {
  emit('space', (dock.value?.offsetHeight ?? 0) + keyboardInset.value)
}

onMounted(() => {
  if (dock.value) {
    observer = new ResizeObserver(measure)
    observer.observe(dock.value)
  }
  measure()
})
onBeforeUnmount(() => observer?.disconnect())
watch(keyboardInset, measure)

async function submit() {
  if (blocksTitleSubmit() || saving.value || !title.value.trim() || !props.ready) return
  saving.value = true
  try {
    error.value = await props.add(title.value, due.value)
    if (!error.value) {
      title.value = ''
      due.value = null
    }
  } finally {
    saving.value = false
  }
}

function openDue() {
  draftDate.value = due.value?.date ?? ''
  draftTime.value = due.value?.time ?? ''
  dueError.value = false
  dialog.value?.showModal()
}

function applyDue() {
  dueError.value = Boolean(draftDate.value && !isDateKey(draftDate.value))
  if (dueError.value) return
  due.value = draftDate.value ? { date: draftDate.value, time: draftTime.value || null } : null
  dialog.value?.close()
}
</script>

<template>
  <div ref="dock" class="shredder-dock" :style="{ bottom: keyboardInset + 'px' }">
    <div class="shredder-dock-inner">
      <p v-if="error" class="shredder-add-error form-error" role="alert">{{ t(error) }}</p>
      <form class="shredder-quick-add" autocomplete="off" @submit.prevent="submit">
        <span class="shredder-state" aria-hidden="true" />
        <label class="sr-only" for="shredder-quick-entry">{{ t('addTask') }}</label>
        <input
          v-model="title"
          id="shredder-quick-entry"
          name="shredder-quick-entry"
          type="text"
          inputmode="text"
          autocomplete="off"
          :placeholder="t('addPlaceholder')"
          :disabled="!ready"
          :readonly="saving"
          enterkeyhint="done"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onTitleKeydown"
        >
        <button type="button" class="shredder-icon-button shredder-due-button" :class="{ 'has-due': due }" :aria-label="dueLabel" :title="dueLabel" :disabled="!ready || saving" aria-haspopup="dialog" @click="openDue"><CalendarDays aria-hidden="true" /></button>
        <button type="submit" class="shredder-icon-button shredder-add-button" :aria-label="t('addTask')" :disabled="!ready || saving || !title.trim()"><Plus aria-hidden="true" /></button>
      </form>
    </div>

    <dialog ref="dueDialog" class="settings-dialog shredder-quick-due-dialog" :style="{ '--shredder-keyboard-inset': keyboardInset + 'px' }" aria-labelledby="shredder-quick-due">
      <form class="settings-form" @submit.prevent="applyDue">
        <h2 id="shredder-quick-due">{{ t('due') }}</h2>
        <ShredderDueFields v-model:date="draftDate" v-model:time="draftTime" />
        <p v-if="dueError" class="form-error" role="alert">{{ t('invalidDue') }}</p>
        <div class="dialog-actions">
          <button v-if="draftDate" type="button" class="text-control" @click="draftDate = ''; draftTime = ''">{{ t('noDue') }}</button>
          <button type="button" class="text-control" @click="dialog?.close()">{{ t('cancel') }}</button>
          <button type="submit" class="primary-control">{{ t('apply') }}</button>
        </div>
      </form>
    </dialog>
  </div>
</template>
