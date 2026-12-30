<script setup lang="ts">
import { Clock3, Eye, EyeOff } from '@lucide/vue'
import type { Shred } from '../data/models'
import type { TaskNotice } from '../composables/useShredder'
import { validShredTime, workBlock, shredStatus, shredOptions, sortedShreds } from '../utils/work-block'
import type { ShredAction } from '../utils/work-block'

const { parent, change } = defineProps<{
  parent: { title: string; shreds?: readonly Shred[] }
  change: (action: ShredAction) => Promise<TaskNotice | null>
}>()
const range = computed(() => workBlock(parent.title))
const startTime = ref('')
const endTime = ref('')
const invalid = ref(false)
const editing = ref<string>()
const rename = ref<{ id: string; previousTitle: string; title: string }>()
const starts = computed(() => shredOptions(range.value))
const ends = computed(() => shredOptions(range.value, startTime.value || starts.value[0]))
const timed = computed(() => !!startTime.value || !!endTime.value)
const next = (item: Shred) => item.completed ? 'open' : range.value && !item.inProgress ? 'inProgress' : 'completed'
const { preferences } = usePreferences()
const confettiId = useId()
const confettiKey = 'nectellar:confetti-visible'
const confettiVisible = useState(confettiKey, () => true)
onMounted(() => {
  try {
    const saved = localStorage.getItem(confettiKey)
    if (saved === 'true' || saved === 'false') confettiVisible.value = saved === 'true'
  } catch { /* Keep the in-memory preference when storage is unavailable. */ }
})
function toggleConfetti() {
  confettiVisible.value = !confettiVisible.value
  try {
    localStorage.setItem(confettiKey, String(confettiVisible.value))
  } catch { /* The toggle still works for this session. */ }
}
const { t: orbitText } = useOrbitText()
const { t } = useShredderText()
const title = ref('')
const adding = ref(false)
const busy = ref(false)
const error = ref<TaskNotice | null>(null)
const input = useTemplateRef<HTMLInputElement[]>('input')
const renameField = useTemplateRef<HTMLInputElement[]>('renameField')
const groups = computed(() => {
  const sorted = sortedShreds(parent.shreds ?? [])
  return [sorted.filter(item => !item.completed), sorted.filter(item => item.completed)]
})
useUpdateGuard(computed(() => busy.value || !!title.value || !!editing.value || !!rename.value))

function reset() {
  rename.value = undefined
  adding.value = false
  editing.value = undefined
  title.value = ''
  startTime.value = ''
  endTime.value = ''
  invalid.value = false
  error.value = null
}

async function editTitle(item: Shred) {
  if (busy.value) return
  reset()
  rename.value = { id: item.id, previousTitle: item.title, title: item.title }
  await nextTick()
  renameField.value?.[0]?.select()
}

async function saveTitle(event?: KeyboardEvent) {
  if (event?.isComposing || event?.keyCode === 229) return
  event?.preventDefault()
  if (busy.value || !rename.value?.title.trim()) return
  busy.value = true
  error.value = await change({ ...rename.value })
  if (!error.value) reset()
  busy.value = false
}

function editTime(item: Shred) {
  reset()
  editing.value = item.id
  startTime.value = item.startTime ?? ''
  endTime.value = item.endTime ?? ''
}

function updateStart() {
  invalid.value = false
  if (!ends.value.includes(endTime.value)) endTime.value = ''
}

async function add() {
  if (busy.value) return
  if (!adding.value && !editing.value) {
    reset()
    adding.value = true
    await nextTick()
    input.value?.[0]?.focus()
    return
  }
  if (!editing.value && !title.value.trim()) return
  invalid.value = !validShredTime(range.value, startTime.value, endTime.value)
  if (invalid.value) return
  const times = timed.value ? { startTime: startTime.value, endTime: endTime.value } : {}
  busy.value = true
  error.value = await change(editing.value ? { id: editing.value, times } : { title: title.value, ...times })
  if (!error.value) reset()
  busy.value = false
}

function enter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void add()
}

async function toggle(item: Shred) {
  if (busy.value) return
  busy.value = true
  const state = next(item)
  error.value = await change({ id: item.id, completed: state === 'completed', inProgress: state === 'inProgress' })
  busy.value = false
}
</script>

<template>
  <div class="shredder-checks">
    <template v-for="(items, index) in groups" :key="index">
      <h4 v-if="index && items.length" class="confetti-heading">
        CONFETTI
        <button type="button" class="confetti-toggle" :aria-expanded="confettiVisible" :aria-controls="confettiId"
          :aria-label="preferences.language === 'ja' ? 'CONFETTIの表示切り替え' : 'Toggle CONFETTI'"
          @click="toggleConfetti">
          <Eye v-if="confettiVisible" aria-hidden="true" />
          <EyeOff v-else aria-hidden="true" />
        </button>
      </h4>
      <ul v-if="items.length" v-show="!index || confettiVisible" :id="index ? confettiId : undefined"
        :class="index ? 'confetti' : 'shreds'">
        <li v-for="item in items" :key="item.id">
          <button type="button" role="checkbox" :aria-checked="item.inProgress ? 'mixed' : item.completed" :disabled="busy"
            :aria-label="item.title + ' · ' + t(shredStatus(item)) + ' → ' + t(next(item))" @click="toggle(item)">
            <span class="shredder-state" :data-state="shredStatus(item)" aria-hidden="true" />
          </button>
          <div v-if="rename?.id === item.id" class="shred-rename">
            <input ref="renameField" v-model="rename.title" :aria-label="t('title')" maxlength="500"
              :readonly="busy" @keydown.enter="saveTitle" @keydown.esc.stop.prevent="reset">
            <button type="button" :disabled="busy" @click="reset">{{ t('cancel') }}</button>
            <button type="button" :disabled="busy || !rename.title.trim()" @click="saveTitle()">{{ t('save') }}</button>
          </div>
          <button v-else type="button" class="shred-label" :disabled="busy" @click="editTitle(item)">
            <span v-if="item.startTime" class="shred-time">{{ item.startTime }}–{{ item.endTime }}</span>
            {{ item.title }}
          </button>
          <button v-if="range && rename?.id !== item.id" type="button" class="shred-edit-time" :disabled="busy"
            :aria-label="item.title + ' · ' + orbitText('time')" @click="editTime(item)">
            <Clock3 aria-hidden="true" />
          </button>
        </li>
      </ul>
      <template v-if="!index">
        <div v-if="range && (adding || editing)" class="shred-times">
          <label>{{ orbitText('startTime') }}
            <select v-model="startTime" :aria-invalid="invalid" @change="updateStart" @keydown.enter="enter">
              <option value="">—</option>
              <option v-for="time in starts" :key="time" :value="time">{{ time }}</option>
            </select>
          </label>
          <label>{{ orbitText('endTime') }}
            <select v-model="endTime" :aria-invalid="invalid" @change="invalid = false" @keydown.enter="enter">
              <option value="">—</option>
              <option v-for="time in ends" :key="time" :value="time">{{ time }}</option>
            </select>
          </label>
        </div>
        <p v-if="invalid" role="alert" class="form-error">
          {{ preferences.language === 'ja' ? '開始・終了を両方選ぶか、両方とも「—」にしてください。' : 'Choose both times or clear both.' }}
        </p>
        <div v-if="!rename" class="shred-add">
          <input v-if="adding" ref="input" v-model="title" type="text" maxlength="500" aria-label="SHREDS"
            :readonly="busy" @keydown.enter="enter" @keydown.esc="reset">
          <button v-if="editing" type="button" :disabled="busy" @click="reset">{{ t('cancel') }}</button>
          <button type="button" :disabled="busy || (adding && !title.trim())" @click="add">{{ editing ? t('save') : '＋ SHREDS' }}</button>
        </div>
      </template>
    </template>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
  </div>
</template>
