import { useAtomValue } from "@effect/atom-react"
import type { ProjectStatus } from "@pp/shared"
import { cn } from "@pp/ui/lib/utils"
import * as Result from "effect/reactivity/AsyncResult"

import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { statusMetaFor } from "@/features/tickets/lib/ticketMeta"

const NO_STATUSES: ReadonlyArray<ProjectStatus> = []

export function StatusIcon({
  status,
  statuses,
  className
}: Readonly<{
  status: string
  statuses: ReadonlyArray<ProjectStatus>
  className?: string
}>) {
  const meta = statusMetaFor(status, statuses)
  const Icon = meta.icon
  return (
    <Icon
      role="img"
      aria-label={meta.label}
      className={cn("size-3.5 shrink-0", meta.className, className)}
      style={meta.color ? { color: meta.color } : undefined}
      strokeWidth={1.75}
    />
  )
}

export function TicketStatusIcon({
  status,
  orgSlug,
  slug,
  className
}: Readonly<{
  status: string
  orgSlug: string
  slug: string
  className?: string
}>) {
  const result = useAtomValue(statusesFor(statusesRequest(orgSlug, slug)))
  return (
    <StatusIcon
      status={status}
      statuses={Result.isSuccess(result) ? result.value : NO_STATUSES}
      className={className}
    />
  )
}
