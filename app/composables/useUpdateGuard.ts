import type { Ref } from 'vue'

// Each mounted editor contributes its own guard, including edits made while checking for updates.
export function useUpdateGuard(pending?: Readonly<Ref<boolean>>) {
  const count = useState('update-blocked-editors', () => 0)
  if (pending) {
    let active = false
    watch(pending, value => {
      if (active === value) return
      active = value
      count.value += value ? 1 : -1
    }, { immediate: true, flush: 'sync' })
    onBeforeUnmount(() => { if (active) count.value-- })
  }
  return computed(() => count.value > 0)
}
