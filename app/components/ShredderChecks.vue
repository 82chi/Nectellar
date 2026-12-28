<script setup lang="ts">
import type { Shred } from '../data/models'
import type { TaskNotice } from '../composables/useShredder'
import { validShredTime, workBlock } from '../utils/work-block'
import type { ShredAction } from '../utils/work-block'

const { parent, change } = defineProps<{
  parent: { title: string; shreds?: readonly Shred[] }
  change: (action: ShredAction) => Promise<TaskNotice | null>
}>()
const range = computed(() => workBlock(parent.title))
const startTime = ref('')
const endTime = ref('')
const invalid = ref(false)
const { preferences } = usePreferences()
const { t: orbitText } = useOrbitText()
const { t } = useShredderText()
const title = ref('')
const adding = ref(false)
const busy = ref(false)
const error = ref<TaskNotice | null>(null)
const input = useTemplateRef('input')
const open = computed(() => parent.shreds?.filter(item => !item.completed) ?? [])
const done = computed(() => parent.shreds?.filter(item => item.completed) ?? [])
useUpdateGuard(computed(() => busy.value || !!title.value))

async function add() {
  if (!adding.value) {
    adding.value = true
    await nextTick()
    input.value?.focus()
    return
  }
  if (!title.value.trim() || busy.value) return
  invalid.value = !!range.value && !validShredTime(range.value, startTime.value, endTime.value)
  if (invalid.value) return
  busy.value = true
  error.value = await change({ title: title.value, ...(range.value && { startTime: startTime.value, endTime: endTime.value }) })
  if (!error.value) {
    title.value = ''
    startTime.value = ''
    endTime.value = ''
    adding.value = false
  }
  busy.value = false
}

function enter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void add()
}

async function toggle(id: string, completed: boolean) {
  if (busy.value) return
  busy.value = true
  error.value = await change({ id, completed })
  busy.value = false
}
</script>

<template>
  <div class="shredder-checks">
    <ul v-if="open.length" class="shreds">
      <li v-for="item in open" :key="item.id">
        <button type="button" role="checkbox" aria-checked="false" :disabled="busy" @click="toggle(item.id, true)">
          <span class="shredder-state" data-state="open" aria-hidden="true" />
          <span v-if="item.startTime" class="shred-time">{{ item.startTime }}–{{ item.endTime }}</span>
          {{ item.title }}
        </button>
      </li>
    </ul>
    <div v-if="adding && range" class="shred-times">
      <label>{{ orbitText('startTime') }}<input v-model="startTime" type="time" :min="range.startTime" :max="range.endTime"
        :aria-invalid="invalid" @input="invalid = false" @keydown.enter="enter"></label>
      <label>{{ orbitText('endTime') }}<input v-model="endTime" type="time" :min="range.startTime" :max="range.endTime"
        :aria-invalid="invalid" @input="invalid = false" @keydown.enter="enter"></label>
    </div>
    <p v-if="invalid && range" role="alert" class="form-error">
      {{ range.startTime }}–{{ range.endTime }} · {{ preferences.language === 'ja' ? '枠内で開始より後の終了時刻を指定してください。' : 'Choose times within the block and an end after the start.' }}
    </p>
    <div class="shred-add">
      <input v-if="adding" ref="input" v-model="title" type="text" maxlength="500" aria-label="SHREDS"
        :readonly="busy" @keydown.enter="enter" @keydown.esc="adding = false; title = ''; invalid = false; startTime = ''; endTime = ''">
      <button type="button" :disabled="busy || (adding && !title.trim())" @click="add">＋ SHREDS</button>
    </div>
    <template v-if="done.length">
      <h4>CONFETTI</h4>
      <ul class="confetti">
        <li v-for="item in done" :key="item.id">
          <button type="button" role="checkbox" aria-checked="true" :disabled="busy" @click="toggle(item.id, false)">
            <span class="shredder-state" data-state="completed" aria-hidden="true" />
            <span v-if="item.startTime" class="shred-time">{{ item.startTime }}–{{ item.endTime }}</span>
          {{ item.title }}
          </button>
        </li>
      </ul>
    </template>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
  </div>
</template>
