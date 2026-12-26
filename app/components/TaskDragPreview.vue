<script setup lang="ts">
defineProps<{ ghost?: { x: number; y: number; title: string } }>()
</script>

<template>
  <Teleport to="body">
    <div v-if="ghost" class="task-drag-preview" aria-hidden="true"
      :style="{ left: ghost.x + 'px', top: ghost.y + 'px' }">{{ ghost.title }}</div>
  </Teleport>
</template>
