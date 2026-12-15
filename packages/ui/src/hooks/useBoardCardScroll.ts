import { useEffect, useRef } from "react"

const MIN_THUMB_SIZE = 18
const SCROLLBAR_TRACK_INSET = 16
const SCROLLBAR_IDLE_MS = 400

export function useBoardCardScroll(isTouch: boolean) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)
  const topFadeRef = useRef<HTMLDivElement | null>(null)
  const bottomFadeRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    const topFade = topFadeRef.current
    const bottomFade = bottomFadeRef.current
    const track = isTouch ? null : trackRef.current
    const thumb = isTouch ? null : thumbRef.current
    if (!viewport || !content) return undefined

    let frame = 0
    let idleTimer: number | undefined
    let dragging = false
    let scrolling = false
    let scrollActive = false
    let dragStartY = 0
    let dragStartScroll = 0
    let clientHeight = viewport.clientHeight
    let contentHeight = viewport.scrollHeight - 8
    let scrollTop = viewport.scrollTop
    let lastTopVisible = false
    let lastBottomVisible = false
    let lastHidden = true
    let lastScrollable: boolean | undefined
    let lastThumbHeight = -1
    let lastThumbOffset = -1

    const extent = () => Math.max(clientHeight, contentHeight + 8)

    const sync = () => {
      frame = 0
      const scrollHeight = extent()
      const maxScroll = scrollHeight - clientHeight
      const topVisible = scrollTop > 2
      const bottomVisible = maxScroll - scrollTop > 2
      if (topFade && topVisible !== lastTopVisible) {
        lastTopVisible = topVisible
        topFade.style.opacity = topVisible ? "1" : "0"
      }
      if (bottomFade && bottomVisible !== lastBottomVisible) {
        lastBottomVisible = bottomVisible
        bottomFade.style.opacity = bottomVisible ? "1" : "0"
      }
      const scrollable = isTouch || maxScroll > 1
      if (scrollable !== lastScrollable) {
        lastScrollable = scrollable
        viewport.tabIndex = scrollable ? 0 : -1
      }
      if (!track || !thumb) return
      if (scrolling && !scrollActive) {
        scrollActive = true
        track.setAttribute("data-scrolling", "")
      }
      const hidden = maxScroll <= 1 || clientHeight <= 0
      if (hidden !== lastHidden) {
        lastHidden = hidden
        track.hidden = hidden
      }
      if (hidden) return
      const trackHeight = Math.max(0, clientHeight - SCROLLBAR_TRACK_INSET)
      const thumbHeight = Math.max(
        MIN_THUMB_SIZE,
        Math.round((clientHeight / scrollHeight) * trackHeight)
      )
      const maxOffset = Math.max(0, trackHeight - thumbHeight)
      const ratio = Math.min(1, Math.max(0, scrollTop / maxScroll))
      const offset = Math.round(ratio * maxOffset)
      if (thumbHeight !== lastThumbHeight) {
        lastThumbHeight = thumbHeight
        thumb.style.height = `${thumbHeight}px`
      }
      if (offset !== lastThumbOffset) {
        lastThumbOffset = offset
        thumb.style.transform = `translate3d(0,${offset}px,0)`
      }
    }

    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(sync)
    }

    const onScroll = () => {
      scrollTop = viewport.scrollTop
      if (track) {
        scrolling = true
        window.clearTimeout(idleTimer)
        idleTimer = window.setTimeout(() => {
          scrolling = false
          if (!dragging && scrollActive) {
            scrollActive = false
            track.removeAttribute("data-scrolling")
          }
        }, SCROLLBAR_IDLE_MS)
      }
      schedule()
    }

    const onThumbDown = (event: globalThis.PointerEvent) => {
      if (!track || !thumb || event.button !== 0) return
      event.preventDefault()
      dragging = true
      dragStartY = event.clientY
      dragStartScroll = viewport.scrollTop
      if (!scrollActive) {
        scrollActive = true
        track.setAttribute("data-scrolling", "")
      }
      thumb.setPointerCapture(event.pointerId)
    }

    const onThumbMove = (event: globalThis.PointerEvent) => {
      if (!dragging) return
      const scrollHeight = extent()
      const maxScroll = scrollHeight - clientHeight
      const trackHeight = Math.max(0, clientHeight - SCROLLBAR_TRACK_INSET)
      const thumbHeight = Math.max(
        MIN_THUMB_SIZE,
        Math.round((clientHeight / scrollHeight) * trackHeight)
      )
      const maxOffset = Math.max(1, trackHeight - thumbHeight)
      const delta = event.clientY - dragStartY
      viewport.scrollTop = dragStartScroll + (delta / maxOffset) * maxScroll
    }

    const onThumbUp = (event: globalThis.PointerEvent) => {
      if (!dragging || !track || !thumb) return
      dragging = false
      if (thumb.hasPointerCapture(event.pointerId))
        thumb.releasePointerCapture(event.pointerId)
      if (!scrolling && scrollActive) {
        scrollActive = false
        track.removeAttribute("data-scrolling")
      }
    }

    sync()
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const block =
          entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
        if (entry.target === viewport) clientHeight = block
        else if (entry.target === content) contentHeight = block
      }
      schedule()
    })
    ro.observe(viewport)
    ro.observe(content)
    viewport.addEventListener("scroll", onScroll, { passive: true })
    thumb?.addEventListener("pointerdown", onThumbDown)
    thumb?.addEventListener("pointermove", onThumbMove)
    thumb?.addEventListener("pointerup", onThumbUp)
    thumb?.addEventListener("pointercancel", onThumbUp)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(idleTimer)
      ro.disconnect()
      viewport.removeEventListener("scroll", onScroll)
      thumb?.removeEventListener("pointerdown", onThumbDown)
      thumb?.removeEventListener("pointermove", onThumbMove)
      thumb?.removeEventListener("pointerup", onThumbUp)
      thumb?.removeEventListener("pointercancel", onThumbUp)
    }
  }, [isTouch])

  return {
    viewportRef,
    contentRef,
    trackRef,
    thumbRef,
    topFadeRef,
    bottomFadeRef
  }
}
