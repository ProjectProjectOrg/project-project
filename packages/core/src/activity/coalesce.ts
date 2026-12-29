import { ContentHash, Estimate, type TicketActivityChange } from "@pp/shared"
import * as Schema from "effect/Schema"

import type { StoredActor } from "./actorRow"
import type * as TicketActivity from "./TicketActivity"

export const DESCRIPTION_EDIT_WINDOW_MS = 10 * 60 * 1000
export const MAX_RETAINED_REVISIONS_PER_TICKET = 100
export const VALUE_CHANGE_WINDOW_MS = 60 * 1000
const sameEstimate = Schema.toEquivalence(Schema.NullOr(Estimate))
const isContentHash = Schema.is(ContentHash)

const hashOf = (hash: string | undefined) =>
  hash !== undefined && isContentHash(hash) ? hash : null

type ValueChange = Extract<
  TicketActivityChange,
  Readonly<{ from: unknown; to: unknown }>
>

const isValueChange = (change: TicketActivityChange): change is ValueChange =>
  "from" in change && "to" in change

const actorKey = (actor: StoredActor) => {
  if (actor.kind === "system") return `system:${actor.source}`
  if (actor.kind === "imported")
    return `imported:${actor.source}:${actor.sourceId}`
  if (actor.kind === "agent") return `agent:${actor.userId}:${actor.clientId}`
  return `user:${actor.userId}`
}

const windowFor = (change: TicketActivityChange) => {
  if (change.kind === "description_edited") return DESCRIPTION_EDIT_WINDOW_MS
  if (isValueChange(change)) return VALUE_CHANGE_WINDOW_MS
  return null
}

const startingFrom = (
  newer: TicketActivityChange,
  older: TicketActivityChange
) => {
  if (newer.kind === "title_changed" && older.kind === "title_changed") {
    return { ...newer, from: older.from }
  }
  if (newer.kind === "status_changed" && older.kind === "status_changed") {
    return { ...newer, from: older.from }
  }
  if (newer.kind === "priority_changed" && older.kind === "priority_changed") {
    return { ...newer, from: older.from }
  }
  if (newer.kind === "type_changed" && older.kind === "type_changed") {
    return { ...newer, from: older.from }
  }
  if (newer.kind === "estimate_changed" && older.kind === "estimate_changed") {
    return { ...newer, from: older.from }
  }
  if (newer.kind === "due_changed" && older.kind === "due_changed") {
    return { ...newer, from: older.from }
  }
  if (
    newer.kind === "description_edited" &&
    older.kind === "description_edited"
  ) {
    const { fromHash: _, ...rest } = newer
    return older.fromHash === undefined
      ? rest
      : { ...rest, fromHash: older.fromHash }
  }
  return newer
}

const isNoOp = (change: TicketActivityChange) => {
  if (change.kind === "estimate_changed") {
    return sameEstimate(change.from, change.to)
  }
  if (change.kind === "description_edited") {
    return change.fromHash !== undefined && change.fromHash === change.toHash
  }
  return isValueChange(change) && change.from === change.to
}

type Run = {
  entry: TicketActivity.StoredTicketActivity
  oldestAt: number
}

export const coalesceActivity = (
  newestFirst: ReadonlyArray<TicketActivity.StoredTicketActivity>
) => {
  const output: Array<Run> = []
  const openRuns = new Map<string, Run>()
  const latestKeyOfKind = new Map<string, string>()
  for (const entry of newestFirst) {
    const window = windowFor(entry.change)
    const at = entry.occurredAt.getTime()
    if (window === null) {
      output.push({ entry, oldestAt: at })
      continue
    }
    const key = `${actorKey(entry.actor)}|${entry.cause ?? ""}|${entry.change.kind}`
    const interrupted = latestKeyOfKind.get(entry.change.kind)
    if (interrupted !== undefined && interrupted !== key) {
      openRuns.delete(interrupted)
    }
    latestKeyOfKind.set(entry.change.kind, key)
    const run = openRuns.get(key)
    if (run !== undefined && run.oldestAt - at <= window) {
      run.oldestAt = at
      run.entry = {
        ...run.entry,
        id: entry.id,
        change: startingFrom(run.entry.change, entry.change)
      }
      continue
    }
    const next: Run = { entry, oldestAt: at }
    openRuns.set(key, next)
    output.push(next)
  }
  return output.map((run) => run.entry).filter((entry) => !isNoOp(entry.change))
}

type StoredRevision = Readonly<{
  id: string
  occurredAt: Date
  actor: StoredActor
  cause: TicketActivity.StoredTicketActivity["cause"]
  fromHash: ContentHash | null
  toHash: ContentHash | null
}>

export const coalesceDescriptionRevisions = (
  newestFirst: ReadonlyArray<TicketActivity.StoredTicketActivity>,
  stored?: ReadonlySet<string>
) => {
  const runs: Array<StoredRevision & Readonly<{ newestAt: number }>> = []
  const priorHashes = new Set<string>()
  const isAvailable = (
    fromHash: ContentHash | null,
    toHash: ContentHash | null
  ) =>
    stored !== undefined &&
    fromHash !== null &&
    toHash !== null &&
    stored.has(fromHash) &&
    stored.has(toHash)
  for (let i = newestFirst.length - 1; i >= 0; i -= 1) {
    const entry = newestFirst[i]
    if (entry === undefined || entry.change.kind !== "description_edited")
      continue
    const fromHash = hashOf(entry.change.fromHash)
    const toHash = hashOf(entry.change.toHash)
    if (fromHash !== null && fromHash === toHash) continue
    const at = entry.occurredAt.getTime()
    const last = runs.at(-1)
    const sameSession =
      last !== undefined &&
      actorKey(last.actor) === actorKey(entry.actor) &&
      last.cause === entry.cause &&
      at - last.newestAt <= DESCRIPTION_EDIT_WINDOW_MS
    const revertsToPrior = toHash !== null && priorHashes.has(toHash)
    const hidesStoredEdit =
      last !== undefined &&
      isAvailable(fromHash, toHash) &&
      !isAvailable(last.fromHash, last.toHash)
    if (sameSession && !revertsToPrior && !hidesStoredEdit) {
      runs[runs.length - 1] = {
        ...last,
        occurredAt: entry.occurredAt,
        toHash,
        newestAt: at
      }
      continue
    }
    if (last?.toHash !== null && last?.toHash !== undefined)
      priorHashes.add(last.toHash)
    if (fromHash !== null) priorHashes.add(fromHash)
    runs.push({
      id: entry.id,
      occurredAt: entry.occurredAt,
      actor: entry.actor,
      cause: entry.cause,
      fromHash,
      toHash,
      newestAt: at
    })
  }
  return runs
    .toReversed()
    .map(
      ({ cause: _cause, newestAt: _newestAt, ...revision }) => revision
    ) satisfies ReadonlyArray<Omit<StoredRevision, "cause">>
}
