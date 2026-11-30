import { useEffect, useState } from "react"

export function useOAuthNotice<A>(
  value: A | undefined,
  toMessage: (value: A | undefined) => string | null,
  clear: () => void
) {
  const [message] = useState(() => toMessage(value))
  useEffect(() => {
    if (value !== undefined) clear()
  }, [value, clear])
  return message
}
