import { Badge } from "@pp/ui/badge"
import { cn } from "@pp/ui/lib/utils"
import * as DateTime from "effect/DateTime"
import type { KeyboardEvent } from "react"

import {
  ActorMark,
  ActorName
} from "@/features/tickets/components/TicketTimeline"
import {
  formatVersionDate,
  formatVersionTime,
  groupVersionsByDate,
  type DateBucket,
  type DescriptionVersion
} from "@/features/tickets/lib/descriptionHistoryVersions"
import { dateLocale } from "@/lib/dateLocale"
import { useNow } from "@/lib/relativeTime"
import { m } from "@/paraglide/messages"

const bucketLabel = (bucket: DateBucket) => {
  switch (bucket.kind) {
    case "today":
      return m.tickets_history_group_today()
    case "yesterday":
      return m.tickets_history_group_yesterday()
    case "days":
      return m.tickets_history_group_days({ count: bucket.count })
    case "lastWeek":
      return m.tickets_history_group_last_week()
    case "weeks":
      return m.tickets_history_group_weeks({ count: bucket.count })
    case "months":
      return m.tickets_history_group_months({ count: bucket.count })
    default:
      return bucket.at.toLocaleDateString(dateLocale(), {
        month: "long",
        year: "numeric"
      })
  }
}

const ROLE_LABELS = {
  current: m.tickets_history_current,
  initial: m.tickets_history_original
} as const

export function VersionRail({
  versions,
  selectedKey,
  onSelect
}: Readonly<{
  versions: ReadonlyArray<DescriptionVersion>
  selectedKey: string
  onSelect: (key: string) => void
}>) {
  const now = DateTime.toDate(DateTime.makeUnsafe(useNow()))
  const groups = groupVersionsByDate(versions, now)
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    event.preventDefault()
    const by = event.key === "ArrowDown" ? 1 : -1
    const at = versions.findIndex((version) => version.key === selectedKey)
    const next = versions[Math.min(versions.length - 1, Math.max(0, at + by))]
    if (next === undefined) return
    onSelect(next.key)
    event.currentTarget
      .closest("nav")
      ?.querySelector<HTMLElement>(`[data-version-key="${next.key}"]`)
      ?.focus()
  }
  return (
    <nav
      aria-label={m.tickets_history_list_label()}
      className="flex max-h-56 min-h-0 flex-col gap-3 overflow-y-auto border-t border-border bg-background/40 p-2 md:max-h-none md:border-t-0 md:border-l"
    >
      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-0.5">
          <h3 className="px-2.5 pt-1 pb-0.5 text-caption text-muted-foreground">
            {bucketLabel(group.bucket)}
          </h3>
          <ul className="flex flex-col gap-0.5">
            {group.versions.map((version) => (
              <li key={version.key}>
                <VersionRow
                  version={version}
                  selected={version.key === selectedKey}
                  onSelect={() => onSelect(version.key)}
                  onKeyDown={step}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

function VersionRow({
  version,
  selected,
  onSelect,
  onKeyDown
}: Readonly<{
  version: DescriptionVersion
  selected: boolean
  onSelect: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}>) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      tabIndex={selected ? 0 : -1}
      data-version-key={version.key}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className="focus-ring flex w-full cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-2 text-left outline-none [corner-shape:var(--button-corner)] not-aria-pressed:hover:bg-hover aria-pressed:bg-accent motion-safe:transition-control motion-safe:duration-100 motion-safe:active:scale-[0.97]"
    >
      <span className="flex min-w-0 items-center gap-1.5 tabular-nums">
        <span className="text-body font-semibold text-foreground">
          {formatVersionDate(version.occurredAt)}
        </span>
        <span className="text-caption text-muted-foreground">
          {formatVersionTime(version.occurredAt)}
        </span>
        {version.role !== "edit" && (
          <Badge variant="outline" size="xs" className="ml-auto">
            {ROLE_LABELS[version.role]()}
          </Badge>
        )}
      </span>
      <span
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-caption",
          version.available ? "text-foreground" : "text-muted-foreground"
        )}
      >
        <ActorMark actor={version.actor} />
        <span className="min-w-0 truncate">
          {version.available ? (
            <ActorName actor={version.actor} />
          ) : (
            m.tickets_history_unavailable()
          )}
        </span>
      </span>
    </button>
  )
}
