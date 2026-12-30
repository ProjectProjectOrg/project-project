import type {
  ActivityCause,
  TicketActivityActor,
  TicketActivityEntry
} from "@pp/shared"
import * as Data from "effect/Data"

export const actorKey = (actor: TicketActivityActor | null) => {
  if (actor === null) return "unknown"
  if (actor.kind === "system") return `system:${actor.source}`
  if (actor.kind === "imported")
    return `imported:${actor.source}:${actor.sourceId}`
  if (actor.kind === "agent") return `agent:${actor.user.id}:${actor.client.id}`
  return `user:${actor.user.id}`
}

export const SPRINT_MOVE_WINDOW_MS = 10 * 1000

export type ActivityItem = Data.TaggedEnum<{
  entry: Readonly<{ key: string; entry: TicketActivityEntry }>
  sprint_moved: Readonly<{
    key: string
    actor: TicketActivityActor | null
    at: Date
    from: string
    to: string
    cause: ActivityCause | null
  }>
}>
export const ActivityItem = Data.taggedEnum<ActivityItem>()

type SprintMembership = Readonly<{
  entry: Extract<TicketActivityEntry, { kind: "change" }>
  direction: "added" | "removed"
  name: string
}>

const sprintMembership = (entry: TicketActivityEntry) => {
  if (entry.kind !== "change") return null
  const { change } = entry
  if (change.kind !== "group_added" && change.kind !== "group_removed") {
    return null
  }
  if (change.groupKind !== "sprint") return null
  return {
    entry,
    direction: change.kind === "group_added" ? "added" : "removed",
    name: change.name
  } satisfies SprintMembership
}

const pairs = (a: SprintMembership, b: SprintMembership) =>
  a.direction !== b.direction &&
  a.name !== b.name &&
  a.entry.cause === b.entry.cause &&
  Math.abs(a.entry.occurredAt.getTime() - b.entry.occurredAt.getTime()) <=
    SPRINT_MOVE_WINDOW_MS

export const activityItems = (entries: ReadonlyArray<TicketActivityEntry>) => {
  const merged = new Set<string>()
  const items: Array<ActivityItem> = []
  for (const entry of entries) {
    if (merged.has(entry.id)) continue
    const own = sprintMembership(entry)
    const partner =
      own === null
        ? undefined
        : entries
            .flatMap((other) => {
              if (other.id === entry.id || merged.has(other.id)) return []
              const membership = sprintMembership(other)
              return membership !== null && pairs(own, membership)
                ? [membership]
                : []
            })
            .at(0)
    if (own === null || partner === undefined) {
      items.push(ActivityItem.entry({ key: entry.id, entry }))
      continue
    }
    merged.add(partner.entry.id)
    const [removed, added] =
      own.direction === "removed" ? [own, partner] : [partner, own]
    items.push(
      ActivityItem.sprint_moved({
        key: `${removed.entry.id}:${added.entry.id}`,
        actor: added.entry.actor,
        at: added.entry.occurredAt,
        from: removed.name,
        to: added.name,
        cause: own.entry.cause
      })
    )
  }
  return items
}
