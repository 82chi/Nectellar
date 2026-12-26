import type { ShredderTask } from '../data/models'

const holdDelay = 300
type Press = { id: string; x: number; y: number; touch?: number; before: string[] }
type Marker = { id: string; after: boolean }

export function useTaskReorder(
  rows: () => readonly ShredderTask[],
  busy: () => boolean,
  save: (before: string[], after: string[]) => Promise<void>,
) {
  const list = useTemplateRef<HTMLElement>('taskList')
  const grabbed = ref<string>()
  const marker = shallowRef<Marker>()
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
    marker.value = undefined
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
    const active = rows().filter(task => task.status !== 'completed')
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
      window.addEventListener('touchend', touchEnd)
      window.addEventListener('touchcancel', cancel)
    }
    timer = window.setTimeout(() => {
      if (!press || busy()) return cancel()
      grabbed.value = task.id
      ghost.value = { x, y, title: task.title }
      mark(x, y)
      frame = requestAnimationFrame(scroll)
    }, holdDelay)
  }

  function mouseDown(event: MouseEvent) {
    if (event.button === 0) begin(event.target, event.clientX, event.clientY)
  }
  function touchStart(event: TouchEvent) {
    if (event.touches.length !== 1) return cancel()
    const touch = event.touches[0]!
    begin(event.target, touch.clientX, touch.clientY, touch.identifier)
  }

  function mark(x: number, y: number) {
    const area = list.value
    if (!area || !press) return
    const box = area.getBoundingClientRect()
    marker.value = undefined
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-task-id]')
    const id = row?.dataset.taskId
    if (!row || !id || !area.contains(row) || !press.before.includes(id)) return
    marker.value = { id, after: press.before.indexOf(id) > press.before.indexOf(press.id) }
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
    const target = marker.value?.id
    cancel()
    if (!target || id === target || busy()) return
    const after = before.filter(item => item !== id)
    after.splice(before.indexOf(target), 0, id)
    void save(before, after)
  }
  function mouseUp(event: MouseEvent) { finish(event.clientX, event.clientY) }
  function touchEnd(event: TouchEvent) {
    const touch = Array.from(event.changedTouches).find(t => t.identifier === press?.touch)
    if (touch) finish(touch.clientX, touch.clientY)
  }

  function suppressClick(event: MouseEvent) {
    if (!grabbed.value && performance.now() >= suppressUntil) return
    event.preventDefault()
    event.stopImmediatePropagation()
    suppressUntil = 0
  }
  function contextMenu(event: MouseEvent) {
    if (press) event.preventDefault()
  }

  onBeforeUnmount(cancel)
  return { grabbed, marker, ghost, mouseDown, touchStart, contextMenu, suppressClick }
}
