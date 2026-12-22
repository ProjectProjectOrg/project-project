import { useParseDate } from "@pp/ui/hooks/useParseDate"
import { useDebouncedValue } from "@tanstack/react-pacer"
import * as DateTime from "effect/DateTime"
import * as Option from "effect/Option"
import { useState } from "react"

export function useTypedDay(query: string) {
  const parseDate = useParseDate()
  const parsed =
    parseDate === null
      ? null
      : Option.getOrNull(
          Option.map(
            parseDate.parseDayAt(query, DateTime.nowUnsafe()),
            DateTime.toDateUtc
          )
        )
  const [settled] = useDebouncedValue(query, { wait: 400 })
  const [lastParsed, setLastParsed] = useState<Date | null>(null)
  if (parsed !== null && parsed.getTime() !== lastParsed?.getTime()) {
    setLastParsed(parsed)
  }
  if (query.trim() === "" && lastParsed !== null) setLastParsed(null)
  const stale = parsed === null && lastParsed !== null && settled !== query
  return {
    typed: parsed ?? (stale ? lastParsed : null),
    stale,
    settled: settled === query
  }
}
