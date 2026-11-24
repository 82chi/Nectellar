<script setup lang="ts">
const date = defineModel<string>('date', { required: true })
const time = defineModel<string>('time', { required: true })
const { t } = useShredderText()
</script>

<template>
  <div class="shredder-due-fields">
    <label>{{ t('dueDate') }}<input v-model="date" type="date" name="dueDate"></label>
    <label>{{ t('dueTime') }}<input v-model="time" type="time" name="dueTime" :disabled="!date"></label>
  </div>
</template>
