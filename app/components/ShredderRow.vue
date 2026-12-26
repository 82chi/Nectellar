<script setup lang="ts">
import { Star } from '@lucide/vue'
import type { ShredderTask } from '../data/models'
import { nextTaskStatus } from '../utils/shredder'
const { task } = defineProps<{ task: ShredderTask; now: number; busy: boolean; pendingCreate: boolean; selectable?: boolean; selected?: boolean }>()
const emit = defineEmits<{ cycle: []; star: []; undo: []; select: [] }>()
const { t } = useShredderText()
</script>

<template>
  <li class="shredder-row" :class="{ 'shredder-completed': task.status === 'completed' }" :data-task-id="task.id">
    <button
      type="button"
      class="shredder-icon-button"
      :aria-label="task.title + ' · ' + t(task.status) + ' → ' + t(nextTaskStatus[task.status])"
      :disabled="busy || pendingCreate"
      @click="emit('cycle')"
    ><span class="shredder-state" :data-state="task.status" aria-hidden="true" /></button>
    <div class="shredder-row-main">
      <button v-if="selectable" type="button" data-task-select :aria-pressed="selected" @click="emit('select')">
        <strong class="shredder-title">{{ task.title }}</strong>
        <ShredderDue :task="task" :now="now" />
      </button>
      <span v-else-if="pendingCreate" class="shredder-title">{{ task.title }}</span>
      <NuxtLink v-else class="shredder-title" :to="'/tasks/' + task.id" :title="task.title">{{ task.title }}</NuxtLink>
      <ShredderDue v-if="!selectable" :task="task" :now="now" />
    </div>
    <button v-if="task.status === 'completed'" type="button" class="shredder-undo" :disabled="busy || pendingCreate" @click="emit('undo')">{{ t('undo') }}</button>
    <button
      type="button" class="shredder-icon-button shredder-star" :aria-pressed="task.starred"
      :aria-label="task.title + ' · ' + t(task.starred ? 'unstar' : 'star')" :disabled="busy || pendingCreate" @click="emit('star')"
    ><Star aria-hidden="true" /></button>
  </li>
</template>
