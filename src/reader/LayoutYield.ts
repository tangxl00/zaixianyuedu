// Foreground pagination yields between frames to keep gestures responsive. A locked
// WebView can suspend rAF, so listening must also be able to finish the next chapter.
export function yieldReaderLayout(): Promise<void> {
  if (document.hidden) return Promise.resolve()
  return new Promise(resolve => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      resolve()
    }
    const onVisibility = () => { if (document.hidden) finish() }
    const frame = window.requestAnimationFrame(finish)
    // Covers suspended frames before WebView delivers its visibility event.
    const timer = window.setTimeout(finish, 50)
    document.addEventListener('visibilitychange', onVisibility)
  })
}
