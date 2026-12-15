const SETTLE = 150

export const trackScrolling = (element: HTMLElement | null) => {
  if (!element) return undefined
  let settle: number | undefined
  let dragging = false
  let active = false
  const onScrollEnd = () => {
    window.clearTimeout(settle)
    settle = undefined
    if (!active) return
    active = false
    element.removeAttribute("data-scroll-active")
  }
  const onScroll = () => {
    // Drop targets must stay hit-testable during any drag, files included.
    if (dragging) return
    if (!active) {
      active = true
      queueMicrotask(() => {
        if (active) element.setAttribute("data-scroll-active", "")
      })
    }
    window.clearTimeout(settle)
    settle = window.setTimeout(onScrollEnd, SETTLE)
  }
  const onDragStart = () => {
    dragging = true
    onScrollEnd()
  }
  const onDragEnd = () => {
    dragging = false
  }
  element.addEventListener("scroll", onScroll, { passive: true })
  element.addEventListener("scrollend", onScrollEnd)
  document.addEventListener("dragstart", onDragStart, true)
  document.addEventListener("dragenter", onDragStart, true)
  document.addEventListener("dragend", onDragEnd, true)
  document.addEventListener("drop", onDragEnd, true)
  document.addEventListener("mousemove", onDragEnd, true)
  return () => {
    element.removeEventListener("scroll", onScroll)
    element.removeEventListener("scrollend", onScrollEnd)
    document.removeEventListener("dragstart", onDragStart, true)
    document.removeEventListener("dragenter", onDragStart, true)
    document.removeEventListener("dragend", onDragEnd, true)
    document.removeEventListener("drop", onDragEnd, true)
    document.removeEventListener("mousemove", onDragEnd, true)
    window.clearTimeout(settle)
    delete element.dataset.scrollActive
  }
}
