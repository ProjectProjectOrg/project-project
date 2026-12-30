import type { ProjectStatus } from "@pp/shared"
import {
  Check,
  Circle,
  CircleDashed,
  CircleDot,
  type IconType
} from "@pp/ui/icons"

import { getStatusIcon } from "@/features/statuses/lib/statusIcons"
import { m } from "@/paraglide/messages"

export type StatusMeta = {
  label: string
  icon: IconType
  className: string
  color: string | null
}

const BASELINE_META = new Map([
  [
    "todo",
    {
      label: m.tickets_status_todo,
      icon: CircleDashed,
      className: "text-muted-foreground",
      color: "var(--muted-foreground)"
    }
  ],
  [
    "in_progress",
    {
      label: m.tickets_status_in_progress,
      icon: CircleDot,
      className: "text-state-info",
      color: "var(--state-info)"
    }
  ],
  [
    "done",
    {
      label: m.tickets_status_done,
      icon: Check,
      className: "text-state-success",
      color: "var(--state-success)"
    }
  ]
])

export function statusLabelFor(
  status: string,
  statuses: ReadonlyArray<ProjectStatus>
) {
  const row = statuses.find((s) => s.slug === status)
  if (row) return row.label
  return BASELINE_META.get(status)?.label() ?? status
}

const statusMetaCache = new WeakMap<
  ReadonlyArray<ProjectStatus>,
  ReadonlyMap<string, StatusMeta>
>()

const statusMetaMapOf = (statuses: ReadonlyArray<ProjectStatus>) => {
  let map = statusMetaCache.get(statuses)
  if (map === undefined) {
    const built = new Map<string, StatusMeta>()
    for (const row of statuses) {
      built.set(row.slug, {
        label: row.label,
        icon: getStatusIcon(row.icon),
        className: "",
        color: row.color
      })
    }
    statusMetaCache.set(statuses, built)
    map = built
  }
  return map
}

export function statusMetaFor(
  status: string,
  statuses: ReadonlyArray<ProjectStatus>
) {
  const cached = statusMetaMapOf(statuses).get(status)
  if (cached !== undefined) return cached
  const baseline = BASELINE_META.get(status)
  if (baseline) return { ...baseline, label: baseline.label() }
  return {
    label: status,
    icon: Circle,
    className: "text-muted-foreground",
    color: "var(--muted-foreground)"
  }
}
