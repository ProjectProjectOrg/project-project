import { startTransition, useEffect, useState } from "react"

export function useDeferredOverscan(
  getScrollElement: () => HTMLElement | null,
  overscan: number,
  initial = 4
) {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const element = getScrollElement()
    const onScroll = () => startTransition(() => setReady(true))
    const timer = window.setTimeout(() => {
      startTransition(() => setReady(true))
    }, 120)
    element?.addEventListener("scroll", onScroll, { passive: true, once: true })
    return () => {
      window.clearTimeout(timer)
      element?.removeEventListener("scroll", onScroll)
    }
  }, [getScrollElement])

  return ready ? overscan : Math.min(initial, overscan)
}
