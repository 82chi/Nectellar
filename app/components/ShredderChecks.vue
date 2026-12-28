<script setup lang="ts">
import type { ShredderTask } from '../data/models'
import type { TaskNotice, useShredder } from '../composables/useShredder'

const { task, store } = defineProps<{ task: ShredderTask; store: ReturnType<typeof useShredder> }>()
const { t } = useShredderText()
const title = ref('')
const adding = ref(false)
const busy = ref(false)
const error = ref<TaskNotice | null>(null)
const input = useTemplateRef('input')
const open = computed(() => task.shreds?.filter(item => !item.completed) ?? [])
const done = computed(() => task.shreds?.filter(item => item.completed) ?? [])
useUpdateGuard(computed(() => busy.value || !!title.value))

async function add() {
  if (!adding.value) {
    adding.value = true
    await nextTick()
    input.value?.focus()
    return
  }
  if (!title.value.trim() || busy.value) return
  busy.value = true
  error.value = await store.perform(repo => repo.changeShred(task.id, { title: title.value }))
  if (!error.value) {
    title.value = ''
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
  error.value = await store.perform(repo => repo.changeShred(task.id, { id, completed }))
  busy.value = false
}
</script>

<template>
  <div class="shredder-checks">
    <ul v-if="open.length" class="shreds">
      <li v-for="item in open" :key="item.id">
        <button type="button" role="checkbox" aria-checked="false" :disabled="busy" @click="toggle(item.id, true)">
          <span class="shredder-state" data-state="open" aria-hidden="true" />
          {{ item.title }}
        </button>
      </li>
    </ul>
    <div class="shred-add">
      <input v-if="adding" ref="input" v-model="title" type="text" maxlength="500" aria-label="SHREDS"
        :readonly="busy" @keydown.enter="enter" @keydown.esc="adding = false; title = ''">
      <button type="button" :disabled="busy || (adding && !title.trim())" @click="add">＋ SHREDS</button>
    </div>
    <template v-if="done.length">
      <h4>CONFETTI</h4>
      <ul class="confetti">
        <li v-for="item in done" :key="item.id">
          <button type="button" role="checkbox" aria-checked="true" :disabled="busy" @click="toggle(item.id, false)">
            <span class="shredder-state" data-state="completed" aria-hidden="true" />
            {{ item.title }}
          </button>
        </li>
      </ul>
    </template>
    <p v-if="error" class="form-error" role="alert">{{ t(error) }}</p>
  </div>
</template>
