import { useState } from "react"

export function useSettledOnce(key: string, settled: boolean) {
  const [settledKey, setSettledKey] = useState(settled ? key : null)
  if (settled && settledKey !== key) setSettledKey(key)
  return settled || settledKey === key
}
