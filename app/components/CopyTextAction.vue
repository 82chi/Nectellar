<script setup lang="ts">
import { Check, Copy, X } from '@lucide/vue'
import { copyMessages } from '../i18n/copy'

const props = defineProps<{ label: string; disabled?: boolean; getText?: () => string; iconFeedback?: boolean }>()
defineSlots<{ default?: (props: { copy: (text: string) => Promise<void>; pending: boolean }) => unknown }>()
const { preferences } = usePreferences()
const messages = computed(() => copyMessages[preferences.value.language])
const trigger = useTemplateRef('trigger')
const dialog = useTemplateRef('dialog')
const fallback = useTemplateRef('fallback')
const id = useId()
const opened = ref(false)
const pending = ref(false)
const copied = ref(false)
const copyCount = ref(0)
const manualText = ref<string | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false

function openDialog() {
  if (!dialog.value || dialog.value.open) return
  const bottom = trigger.value?.getBoundingClientRect().bottom ?? 0
  dialog.value.style.setProperty('--copy-top', bottom + 6 + 'px')
  dialog.value.showModal()
  opened.value = true
}

function onClose() {
  if (dialog.value?.open) return
  opened.value = false
  manualText.value = null
  trigger.value?.focus({ preventScroll: true })
}

function selectText() {
  fallback.value?.focus({ preventScroll: true })
  fallback.value?.select()
}

function clearSuccess() {
  copied.value = false
  clearTimeout(timer)
}

async function copy(text: string) {
  if (pending.value) return
  const fromDialog = dialog.value?.open
  pending.value = true
  if (!props.iconFeedback) clearSuccess()
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable')
    await navigator.clipboard.writeText(text)
    if (disposed || (fromDialog && !dialog.value?.open)) return
    dialog.value?.close()
    clearTimeout(timer)
    copied.value = true
    copyCount.value++
    timer = setTimeout(clearSuccess, props.iconFeedback ? 1500 : 2400)
  } catch {
    if (disposed || (fromDialog && !dialog.value?.open)) return
    clearSuccess()
    manualText.value = text
    openDialog()
    await nextTick()
    selectText()
  } finally {
    pending.value = false
  }
}

function activate() {
  if (props.getText) void copy(props.getText())
  else openDialog()
}

onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
})
</script>

<template>
  <div class="copy-action">
    <button
      ref="trigger" class="round-control copy-trigger" type="button" :aria-label="label"
      :class="{ 'copy-trigger--copied': iconFeedback && copied }"
      :disabled="disabled || pending" :aria-haspopup="getText ? undefined : 'dialog'"
      :aria-expanded="getText ? undefined : opened" :aria-controls="id"
      @click="activate"
    >
      <Check v-if="iconFeedback && copied" aria-hidden="true" />
      <Copy v-else aria-hidden="true" />
    </button>
    <p class="copy-status" :class="{ 'sr-only': iconFeedback }" role="status">
      <span v-if="copied" :key="copyCount">{{ messages.copied }}</span>
    </p>
    <dialog
      :id="id" ref="dialog" class="settings-dialog copy-panel" :aria-labelledby="id + '-title'"
      @close="onClose" @click.self="dialog?.close()"
    >
      <div class="copy-panel-content">
        <header class="copy-panel-header">
          <h2 :id="id + '-title'" tabindex="-1" autofocus>{{ label }}</h2>
          <button class="round-control" type="button" :aria-label="messages.close" @click="dialog?.close()"><X aria-hidden="true" /></button>
        </header>
        <template v-if="manualText !== null">
          <p class="form-error" role="alert">{{ messages.failed }}</p>
          <label class="copy-manual-text">
            <span>{{ messages.manual }}</span>
            <textarea ref="fallback" readonly :value="manualText" rows="5" />
          </label>
          <button class="primary-control" type="button" @click="selectText">{{ messages.selectText }}</button>
        </template>
        <slot v-else-if="opened" :copy="copy" :pending="pending" />
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.copy-action { flex: none; margin-inline-start: auto; }
.copy-trigger { width: 2.75rem; padding: 0; border-radius: .75rem; }
.copy-trigger:disabled { opacity: .55; }
.copy-trigger.copy-trigger--copied {
  border-color: #a4c8ad;
  background: #deeee1;
  color: #24613a;
}
[data-theme="dark"] .copy-trigger.copy-trigger--copied {
  border-color: #446b50;
  background: #274532;
  color: #b4e1bf;
}
.copy-status:not(.sr-only):not(:empty) {
  position: fixed;
  z-index: 12;
  inset-inline: 0;
  bottom: max(.8rem, env(safe-area-inset-bottom));
  width: fit-content;
  max-width: calc(100% - 1.5rem);
  margin-inline: auto;
  padding: .5rem .8rem;
  border: 1px solid var(--line);
  border-radius: .75rem;
  background: var(--surface-raised);
  box-shadow: var(--shadow);
  font-size: .85rem;
  pointer-events: none;
}
.settings-dialog.copy-panel {
  --copy-edge: max(.625rem, env(safe-area-inset-right), calc((100% - var(--content-width)) / 2));
  --copy-position: min(var(--copy-top, 0px), 32dvh);
  position: fixed;
  inset: var(--copy-position) var(--copy-edge) auto auto;
  margin: 0;
  width: min(25rem, calc(100% - max(.625rem, env(safe-area-inset-left)) - var(--copy-edge)));
  max-height: calc(100dvh - var(--copy-position) - max(.625rem, env(safe-area-inset-bottom)));
  overscroll-behavior: contain;
}
.copy-panel::backdrop { background: #0002; }
.copy-panel-content { display: grid; gap: .65rem; min-width: 0; padding: .75rem; }
.copy-panel-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.copy-panel-header h2 { font-size: 1rem; font-weight: 700; }
.copy-panel-header h2:focus { outline: none; }
.copy-manual-text { display: grid; gap: .35rem; font-size: .875rem; }
.copy-manual-text textarea {
  width: 100%;
  min-width: 0;
  padding: .55rem;
  border: 1px solid var(--input-line);
  border-radius: .65rem;
  background: var(--surface);
  font-size: 1rem;
  resize: vertical;
}
</style>
