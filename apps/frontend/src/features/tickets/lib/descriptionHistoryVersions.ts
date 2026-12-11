import {
  parseTicketBlocks,
  serializeTicketBlocks,
  TicketBlockSegment,
  type TicketActivityActor,
  type TicketDescriptionRevision,
  type TicketDetail
} from "@pp/shared"

import { dateLocale } from "@/lib/dateLocale"

export type DescriptionVersion = Readonly<{
  key: string
  revisionId: string
  side: "from" | "to"
  role: "current" | "edit" | "initial"
  occurredAt: Date
  actor: TicketActivityActor | null
  available: boolean
}>

export function descriptionVersions(
  items: ReadonlyArray<TicketDescriptionRevision>,
  ticket: Pick<TicketDetail, "createdAt" | "creator">
) {
  const edits = items.map(
    (item, index) =>
      ({
        key: `${item.id}:to`,
        revisionId: item.id,
        side: "to",
        role: index === 0 ? "current" : "edit",
        occurredAt: item.occurredAt,
        actor: item.actor,
        available: item.available
      }) satisfies DescriptionVersion
  )
  const oldest = items.at(-1)
  if (oldest === undefined || !oldest.available) return edits
  const initial = {
    key: `${oldest.id}:from`,
    revisionId: oldest.id,
    side: "from",
    role: "initial",
    occurredAt: ticket.createdAt,
    actor:
      ticket.creator === null ? null : { kind: "user", user: ticket.creator },
    available: true
  } satisfies DescriptionVersion
  return [...edits, initial] satisfies ReadonlyArray<DescriptionVersion>
}

export type DateBucket =
  | Readonly<{ kind: "today" }>
  | Readonly<{ kind: "yesterday" }>
  | Readonly<{ kind: "days"; count: number }>
  | Readonly<{ kind: "lastWeek" }>
  | Readonly<{ kind: "weeks"; count: number }>
  | Readonly<{ kind: "months"; count: number }>
  | Readonly<{ kind: "month"; at: Date }>

const DAY_MS = 24 * 60 * 60 * 1000

const localDay = (date: Date) =>
  Math.floor((date.getTime() - date.getTimezoneOffset() * 60_000) / DAY_MS)

export function dateBucket(at: Date, now: Date) {
  const days = localDay(now) - localDay(at)
  if (days <= 0) return { kind: "today" } satisfies DateBucket
  if (days === 1) return { kind: "yesterday" } satisfies DateBucket
  if (days < 7) return { kind: "days", count: days } satisfies DateBucket
  if (days < 14) return { kind: "lastWeek" } satisfies DateBucket
  if (days < 30)
    return { kind: "weeks", count: Math.floor(days / 7) } satisfies DateBucket
  const months =
    (now.getFullYear() - at.getFullYear()) * 12 + now.getMonth() - at.getMonth()
  if (months < 12)
    return {
      kind: "months",
      count: Math.max(1, months)
    } satisfies DateBucket
  return { kind: "month", at } satisfies DateBucket
}

const bucketKey = (bucket: DateBucket) => {
  switch (bucket.kind) {
    case "month":
      return `month:${bucket.at.getFullYear()}:${bucket.at.getMonth()}`
    case "days":
    case "weeks":
    case "months":
      return `${bucket.kind}:${bucket.count}`
    default:
      return bucket.kind
  }
}

export type VersionGroup = Readonly<{
  key: string
  bucket: DateBucket
  versions: ReadonlyArray<DescriptionVersion>
}>

export function groupVersionsByDate(
  versions: ReadonlyArray<DescriptionVersion>,
  now: Date
) {
  const groups: Array<VersionGroup> = []
  for (const version of versions) {
    const bucket: DateBucket = dateBucket(version.occurredAt, now)
    const key = bucketKey(bucket)
    const last = groups.at(-1)
    if (last?.key === key)
      groups[groups.length - 1] = {
        ...last,
        versions: [...last.versions, version]
      }
    else groups.push({ key, bucket, versions: [version] })
  }
  return groups satisfies ReadonlyArray<VersionGroup>
}

export const freezeHistoricalBlocks = (markdown: string) =>
  serializeTicketBlocks(
    parseTicketBlocks(markdown).map((segment) =>
      TicketBlockSegment.$is("block")(segment) && segment.sync === true
        ? TicketBlockSegment.block({
            type: segment.type,
            content: segment.content
          })
        : segment
    )
  )

export const formatVersionDate = (at: Date) =>
  at.toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric"
  })

export const formatVersionTime = (at: Date) =>
  at.toLocaleTimeString(dateLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  })
