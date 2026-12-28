import type { ShredderTask } from '../data/models'

const holdDelay = 300
type Press = { id: string; x: number; y: number; touch?: number; before: string[] }
type Slot = { id: string; top: number; bottom: number }
type Layout = { slots: Slot[]; source: number; height: number }

export function useTaskReorder(
  rows: () => readonly ShredderTask[],
  busy: () => boolean,
  save: (before: string[], after: string[]) => Promise<void>,
) {
  const list = useTemplateRef<HTMLElement>('taskList')
  const grabbed = ref<string>()
  const layout = shallowRef<Layout>()
  const destination = ref<number>()
  const pending = shallowRef<string[]>()
  const displayRows = computed(() => {
    const ordered = pending.value
    const current = rows()
    if (!ordered) return current
    const tasks = new Map(current.map(task => [task.id, task]))
    const ids = new Set(ordered)
    const visible = ordered.filter(id => tasks.has(id))
    let index = 0
    return current.map(task => ids.has(task.id) ? tasks.get(visible[index++]!)! : task)
  })
  const ghost = shallowRef<{ x: number; y: number; title: string }>()
  let press: Press | undefined
  let timer: number | undefined
  let frame: number | undefined
  let suppressUntil = 0
  useUpdateGuard(computed(() => !!grabbed.value))

  function detach() {
    clearTimeout(timer)
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    window.removeEventListener('mousemove', mouseMove)
    window.removeEventListener('mouseup', mouseUp)
    window.removeEventListener('touchmove', touchMove)
    window.removeEventListener('touchend', touchEnd)
    window.removeEventListener('touchcancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', escape)
    document.removeEventListener('visibilitychange', cancel)
  }

  function cancel() {
    if (grabbed.value) suppressUntil = performance.now() + 420
    detach()
    press = undefined
    layout.value = undefined
    destination.value = undefined
    grabbed.value = undefined
    ghost.value = undefined
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') cancel()
  }

  function begin(target: EventTarget | null, x: number, y: number, touch?: number) {
    if (press || busy() || !(target instanceof Element)) return
    if (target.closest('input, button:not([data-task-select]), [data-task-edit]')) return
    const id = target.closest<HTMLElement>('[data-task-id]')?.dataset.taskId
    const active = rows().filter(task => task.status !== 'completed' && !task.due)
    const task = active.find(item => item.id === id)
    if (!task || active.length < 2) return
    press = { id: task.id, x, y, touch, before: active.map(item => item.id) }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', escape)
    document.addEventListener('visibilitychange', cancel)
    if (touch === undefined) {
      window.addEventListener('mousemove', mouseMove)
      window.addEventListener('mouseup', mouseUp)
    } else {
      window.addEventListener('touchmove', touchMove, { passive: false })
      window.addEventListener('touchend', touchEnd, { passive: false })
      window.addEventListener('touchcancel', cancel)
    }
    timer = window.setTimeout(() => {
      if (!press || busy()) return cancel()
      const area = list.value
      if (!area) return cancel()
      const origin = area.getBoundingClientRect().top - area.scrollTop
      const slots: Slot[] = []
      for (const element of area.querySelectorAll<HTMLElement>('[data-task-id]')) {
        const rowId = element.dataset.taskId!
        if (!press.before.includes(rowId)) continue
        const box = element.getBoundingClientRect()
        slots.push({ id: rowId, top: box.top - origin, bottom: box.bottom - origin })
      }
      const source = slots.findIndex(slot => slot.id === task.id)
      if (source < 0 || slots.length !== press.before.length || slots.some((slot, index) => slot.id !== press?.before[index])) return cancel()
      const originRow = slots[source]!
      layout.value = { slots, source, height: originRow.bottom - originRow.top }
      grabbed.value = task.id
      ghost.value = { x, y, title: task.title }
      mark(x, y)
      frame = requestAnimationFrame(scroll)
    }, holdDelay)
  }

  function mouseDown(event: MouseEvent) {
    if (event.button !== 0) return
    begin(event.target, event.clientX, event.clientY)
    if (press) event.preventDefault()
  }
  function touchStart(event: TouchEvent) {
    if (event.touches.length !== 1) return cancel()
    const touch = event.touches[0]!
    begin(event.target, touch.clientX, touch.clientY, touch.identifier)
  }

  // Hit-test the original slots. Translated rows and the empty gap must not change the target.
  function mark(x: number, y: number) {
    const area = list.value
    const geometry = layout.value
    destination.value = undefined
    if (!area || !geometry) return
    const box = area.getBoundingClientRect()
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return
    const position = y - box.top + area.scrollTop
    const { slots, source } = geometry
    const first = slots[0]!
    const last = slots[slots.length - 1]!
    if (position < first.top || position > last.bottom) return
    let index = source
    while (index < slots.length - 1 && position >= slots[index]!.bottom) index++
    while (index > 0 && position < slots[index]!.top) index--
    destination.value = index
  }

  function rowStyle(id: string) {
    const geometry = layout.value
    const target = destination.value
    if (!geometry || target === undefined) return
    const { slots, source, height } = geometry
    const index = slots.findIndex(slot => slot.id === id)
    if (index < 0) return
    const shift = index > source && index <= target ? -height : index < source && index >= target ? height : 0
    if (shift) return { transform: 'translateY(' + shift + 'px)' }
  }

  function scroll() {
    if (!ghost.value || !list.value) return
    const { x, y } = ghost.value
    const area = list.value
    const rect = area.getBoundingClientRect()
    const internal = area.scrollHeight > area.clientHeight
    const top = internal ? Math.max(0, rect.top) : 0
    const bottom = internal ? Math.min(innerHeight, rect.bottom) : innerHeight
    if (x >= rect.left && x <= rect.right && y >= top && y <= bottom) {
      const delta = y < top + 32 ? -7 : y > bottom - 32 ? 7 : 0
      if (delta) {
        if (internal) area.scrollTop += delta
        else window.scrollBy(0, delta)
        mark(x, y)
      }
    }
    frame = requestAnimationFrame(scroll)
  }

  function move(x: number, y: number, event: Event) {
    if (!press) return
    if (!ghost.value) {
      if (Math.hypot(x - press.x, y - press.y) > 9) cancel()
      return
    }
    if (event.cancelable) event.preventDefault()
    ghost.value = { ...ghost.value, x, y }
    mark(x, y)
  }

  function mouseMove(event: MouseEvent) {
    if (!event.buttons) return cancel()
    move(event.clientX, event.clientY, event)
  }
  function touchMove(event: TouchEvent) {
    if (event.touches.length !== 1) return cancel()
    const touch = event.touches[0]!
    if (touch.identifier === press?.touch) move(touch.clientX, touch.clientY, event)
  }

  function finish(x: number, y: number) {
    if (!press || !grabbed.value) return cancel()
    mark(x, y)
    const { before, id } = press
    const target = destination.value
    cancel()
    if (target === undefined || before[target] === id || busy()) return
    const after = before.filter(item => item !== id)
    after.splice(target, 0, id)
    pending.value = after
    void save(before, after).finally(() => { pending.value = undefined })
  }
  function mouseUp(event: MouseEvent) { finish(event.clientX, event.clientY) }
  function touchEnd(event: TouchEvent) {
    const touch = Array.from(event.changedTouches).find(t => t.identifier === press?.touch)
    if (touch) {
      if (grabbed.value && event.cancelable) event.preventDefault()
      finish(touch.clientX, touch.clientY)
    }
  }

  function suppressClick(event: MouseEvent) {
    if (!grabbed.value && (event.detail === 0 || performance.now() >= suppressUntil)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    suppressUntil = 0
  }
  function contextMenu(event: MouseEvent) {
    if (press) event.preventDefault()
  }

  onBeforeUnmount(cancel)
  return { displayRows, rowStyle, grabbed, ghost, mouseDown, touchStart, contextMenu, suppressClick }
}
