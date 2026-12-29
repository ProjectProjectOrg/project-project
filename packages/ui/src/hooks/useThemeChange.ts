import { useEffect, useEffectEvent } from "react"

export function useThemeChange(listener: () => void) {
  const onChange = useEffectEvent(listener)
  useEffect(() => {
    const observer = new MutationObserver(() => onChange())
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"]
    })
    return () => observer.disconnect()
  }, [])
}
