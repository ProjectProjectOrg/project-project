import { CommandMenuItem } from "@pp/ui/command-menu"
import { Check } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"
import type { ReactNode } from "react"

import { dateLocale } from "@/lib/dateLocale"

const FIGURE_SPACE = " "

const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dateLocale(), options).format(date)

const monthDay = (date: Date) =>
  new Intl.DateTimeFormat(dateLocale(), { month: "short", day: "numeric" })
    .formatToParts(date)
    .map((part) =>
      part.type === "day" ? part.value.padStart(2, FIGURE_SPACE) : part.value
    )
    .join("")

export function DateColumns({
  weekday,
  start,
  end
}: Readonly<{ weekday: Date | null; start: Date; end?: Date }>) {
  return (
    <span
      className={cn(
        "inline-grid items-baseline text-left whitespace-pre tabular-nums",
        end === undefined
          ? "grid-cols-[2rem_auto]"
          : "grid-cols-[2rem_auto_1.5rem_auto]"
      )}
    >
      <span>
        {weekday === null ? null : format(weekday, { weekday: "short" })}
      </span>
      <span>{monthDay(start)}</span>
      {end === undefined ? null : (
        <>
          <span className="text-center">→</span>
          <span>{monthDay(end)}</span>
        </>
      )}
    </span>
  )
}

export function DateRow({
  value,
  label,
  detail,
  current,
  dimmed
}: Readonly<{
  value: string
  label: string
  detail: ReactNode
  current?: boolean
  dimmed?: boolean
}>) {
  return (
    <CommandMenuItem value={value} dimmed={dimmed}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-body text-muted-foreground tabular-nums">
        {detail}
      </span>
      {current !== undefined && (
        <Check
          aria-hidden={!current}
          className={cn("size-3.5 shrink-0", !current && "invisible")}
          strokeWidth={1.75}
        />
      )}
    </CommandMenuItem>
  )
}
