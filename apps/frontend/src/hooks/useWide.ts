import { useSyncExternalStore } from "react"

// Wide enough for a list and its detail side by side.
const WIDE = "(min-width: 1024px)"

const subscribeWide = (notify: () => void) => {
  const query = window.matchMedia(WIDE)
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}

export const useWide = () =>
  useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches)
