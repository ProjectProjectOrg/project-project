import { useEffect, useState } from "react"

/**
 * Reads what an OAuth redirect left in the URL once, then clears it, so a
 * reload or a shared link doesn't show the message again.
 */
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
