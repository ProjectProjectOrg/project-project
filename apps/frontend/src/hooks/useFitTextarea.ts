import { useLayoutEffect, type RefObject } from "react"

export function useFitTextarea(
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  value: string
) {
  useLayoutEffect(() => {
    const element = fieldRef.current
    if (!element) return undefined
    const fit = () => {
      element.style.height = "auto"
      element.style.height = `${element.scrollHeight}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new value is what changes the height to fit
  }, [fieldRef, value])
}
