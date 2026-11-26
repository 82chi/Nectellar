// Safari can report compositionend just before the Enter that confirmed it.
const imeConfirmationWindow = 80

export function useShredderKeyboard() {
  let composing = false
  let compositionEndedAt = -Infinity
  let suppressSubmitUntil = -Infinity
  const keyboardInset = ref(0)

  function onCompositionStart() {
    composing = true
    compositionEndedAt = -Infinity
    suppressSubmitUntil = -Infinity
  }

  function onCompositionEnd() {
    composing = false
    compositionEndedAt = performance.now()
  }

  function onTitleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.code !== 'Enter' && event.code !== 'NumpadEnter') return
    const now = performance.now()
    const confirming = composing || event.isComposing || event.keyCode === 229
      || now - compositionEndedAt < imeConfirmationWindow
    compositionEndedAt = -Infinity
    // Leave the keyboard event intact so the native IME can commit the candidate.
    suppressSubmitUntil = confirming ? now + imeConfirmationWindow : -Infinity
  }

  function blocksTitleSubmit() {
    return composing || performance.now() < suppressSubmitUntil
  }

  function measureViewport() {
    const viewport = window.visualViewport
    keyboardInset.value = viewport && Math.abs(viewport.scale - 1) < .02
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0
  }

  onMounted(() => {
    window.addEventListener('resize', measureViewport)
    window.visualViewport?.addEventListener('resize', measureViewport)
    window.visualViewport?.addEventListener('scroll', measureViewport)
    measureViewport()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('resize', measureViewport)
    window.visualViewport?.removeEventListener('resize', measureViewport)
    window.visualViewport?.removeEventListener('scroll', measureViewport)
  })

  return { onCompositionStart, onCompositionEnd, onTitleKeydown, blocksTitleSubmit, keyboardInset }
}
