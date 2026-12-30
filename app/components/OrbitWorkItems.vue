<script setup lang="ts">
import type { OrbitEvent } from '../data/models'
import { shredStatus, sortedShreds } from '../utils/work-block'
import { assignLanes, minutes } from '../utils/orbit-timeline'

const { event } = defineProps<{ event: OrbitEvent }>()
const { preferences } = usePreferences()
const anchor = useTemplateRef('anchor')
const size = shallowRef({ width: 0, height: 0 })
let observer: ResizeObserver | undefined
onMounted(() => {
  const parent = anchor.value?.parentElement
  if (!parent) return
  observer = new ResizeObserver(([entry]) => {
    if (entry) size.value = { width: entry.contentRect.width, height: entry.target.clientHeight }
  })
  observer.observe(parent)
})
onBeforeUnmount(() => observer?.disconnect())

const start = computed(() => minutes(event.startTime!))
const duration = computed(() => minutes(event.endTime!) - start.value)
const groups = computed(() => {
  const { height, width } = size.value
  const labelMinutes = height ? 18 * duration.value / height : 0
  const rows = sortedShreds(event.shreds ?? []).flatMap(item => {
    if (!item.startTime || !item.endTime) return []
    const at = minutes(item.startTime)
    return [{ item, start: at, finish: Math.max(minutes(item.endTime), at + labelMinutes), lane: 0, lanes: 1 }]
  })
  return assignLanes(rows).map(group => {
    const lanes = group[0]!.lanes
    const capacity = Math.max(1, Math.floor(width / 60))
    const visible = lanes <= capacity ? group : group.filter(row => row.lane < capacity - 1)
    const hidden = group.filter(row => !visible.includes(row))
    return { visible, hidden, columns: Math.min(lanes, capacity) }
  })
})

function position(at: number, lane: number, columns: number) {
  return { top: (at - start.value) / duration.value * 100 + '%', left: lane / columns * 100 + '%', width: 100 / columns + '%' }
}
</script>

<template>
  <span ref="anchor" class="sr-only">{{ event.title }} {{ event.startTime }}–{{ event.endTime }}</span>
  <strong v-if="!groups.length">{{ event.title }}</strong>
  <template v-for="group in groups" :key="group.visible[0]?.item.id ?? group.hidden[0]?.item.id">
    <span v-for="row in group.visible" :key="row.item.id" class="desk-work-item"
      :style="position(row.start, row.lane, group.columns)">
      <i class="shredder-state" :data-state="shredStatus(row.item)" aria-hidden="true" />
      <span>{{ row.item.title }}</span>
    </span>
    <span v-if="group.hidden.length" class="desk-work-item work-overflow"
      :style="position(group.hidden[0]!.start, group.columns - 1, group.columns)">
      +{{ group.hidden.length }}{{ preferences.language === 'ja' ? '件' : '' }}
    </span>
  </template>
</template>
