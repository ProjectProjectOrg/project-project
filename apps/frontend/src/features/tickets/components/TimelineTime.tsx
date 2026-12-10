import { cn } from "@pp/ui/lib/utils"

import { dateLocale } from "@/lib/dateLocale"
import { formatRelative, useNow } from "@/lib/relativeTime"

export function TimelineTime({
  at,
  className
}: Readonly<{ at: Date; className?: string }>) {
  const now = useNow()
  return (
    <time
      className={cn("text-muted-foreground tabular-nums", className)}
      dateTime={at.toISOString()}
      title={at.toLocaleString(dateLocale(), {
        dateStyle: "medium",
        timeStyle: "short"
      })}
    >
      {formatRelative(at, now)}
    </time>
  )
}
