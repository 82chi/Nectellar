<script setup lang="ts">
import { CalendarDays, ChevronDown, ChevronRight, ListTodo, Star } from '@lucide/vue'
import { eventsOn } from '../utils/orbit-dates'

const orbit = useOrbitEvents()
const orbitText = useOrbitText()
const tasks = useShredder()
const taskText = useShredderText()
const taskSummary = computed(() => {
  if (tasks.status.value === 'loading') return taskText.t('loading')
  if (tasks.status.value === 'error') return taskText.t('loadError')
  return taskText.count(tasks.active.value.length)
})
const route = useRoute()
const router = useRouter()
const expanded = computed(() => route.query.heavyMellow === 'open')

function toggleExpanded() {
  const query = { ...route.query }
  if (expanded.value) delete query.heavyMellow
  else query.heavyMellow = 'open'
  return router.replace({ query, hash: route.hash })
}
const todayEvents = computed(() => eventsOn(orbit.events.value, orbit.today.value))
const orbitSummary = computed(() => {
  if (orbit.status.value === 'loading') return orbitText.t('loading')
  if (orbit.status.value === 'error') return orbitText.t('loadError')
  return orbitText.count('todayCount', todayEvents.value.length)
})
</script>

<template>
  <section class="summary-card" aria-labelledby="summary-heading">
    <h2 id="summary-heading">
      <button
        class="summary-toggle"
        type="button"
        :aria-expanded="expanded"
        aria-controls="summary-content"
        @click="toggleExpanded"
      >
        <span class="summary-icon"><CalendarDays aria-hidden="true" /></span>
        <span class="summary-heading">
          <span class="section-name">Heavy Mellow</span>
          <span class="summary-subtitle">{{ orbitSummary }} · {{ taskSummary }}</span>
        </span>
        <ChevronDown class="summary-chevron" aria-hidden="true" />
      </button>
    </h2>
    <div id="summary-content" class="summary-expansion" :class="{ 'is-open': expanded }" :aria-hidden="!expanded" :inert="!expanded">
      <div class="summary-expansion-inner">
        <div class="summary-details">
          <NuxtLink
            class="summary-detail summary-detail-link"
            to="/orbit"
            aria-labelledby="summary-orbit-heading"
            aria-describedby="summary-orbit-count"
          >
            <h3 id="summary-orbit-heading">
              <CalendarDays aria-hidden="true" /> ORBiT
              <ChevronRight class="summary-link-chevron" aria-hidden="true" />
            </h3>
            <p id="summary-orbit-count" :role="orbit.status.value === 'error' ? 'alert' : undefined">{{ orbitSummary }}</p>
            <OrbitAgenda v-if="orbit.status.value === 'ready' && todayEvents.length" :events="todayEvents" />
          </NuxtLink>
          <NuxtLink class="summary-detail summary-detail-link" to="/tasks" aria-labelledby="summary-shredder-heading" aria-describedby="summary-shredder-count">
            <h3 id="summary-shredder-heading">
              <ListTodo aria-hidden="true" /> Shredder
              <ChevronRight class="summary-link-chevron" aria-hidden="true" />
            </h3>
            <p id="summary-shredder-count" :role="tasks.status.value === 'error' ? 'alert' : undefined">{{ taskSummary }}</p>
            <ul v-if="tasks.status.value === 'ready'" class="shredder-summary-list">
              <li v-for="task in tasks.active.value.slice(0, 3)" :key="task.id">
                <span class="shredder-summary-title">
                  <Star v-if="task.starred" :aria-label="taskText.t('starred')" role="img" />
                  <span>{{ task.title }}</span>
                </span>
                <ShredderDue :task="task" :now="tasks.now.value" />
              </li>
            </ul>
          </NuxtLink>
        </div>
      </div>
    </div>
  </section>
</template>
