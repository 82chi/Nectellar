<script setup lang="ts">
import type { ShredderTask } from '../data/models'
import { copyMessages } from '../i18n/copy'
import { shredderCopyText } from '../utils/copy-text'

const props = defineProps<{ tasks: readonly ShredderTask[]; disabled: boolean }>()
const { preferences } = usePreferences()
const copyTasks = () => shredderCopyText(props.tasks, preferences.value.language)
</script>

<template>
  <CopyTextAction :label="copyMessages[preferences.language].tasks" :get-text="copyTasks" icon-feedback :disabled="disabled" />
</template>
