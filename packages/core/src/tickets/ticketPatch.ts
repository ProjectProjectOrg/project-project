import type { TicketPolicy } from "@pp/access/policies"
import {
  applyListEdit,
  type DueChange,
  isEpic,
  type TicketFlag,
  type UpdateTicketInput
} from "@pp/shared"
import * as Equal from "effect/Equal"
import type * as Types from "effect/Types"

import { openSprintOf, type SprintFiles } from "../groups/sprintMembership"
import type * as TicketDocs from "./TicketDocs"
import type { HierarchyChange } from "./ticketHierarchy"

export type TicketPatch = UpdateTicketInput

const listChanged = (
  next: ReadonlyArray<string>,
  current: ReadonlyArray<string>
) =>
  next.length !== current.length ||
  next.some((value, index) => value !== current[index])

const uniqueOrUndefined = <A>(values: ReadonlyArray<A>) =>
  values.length === 0 ? undefined : [...new Set(values)]

const flagOf = (
  existing: TicketFlag | undefined,
  patch: TicketPatch["flag"],
  actor: string,
  now: Date
) => {
  if (patch === undefined) return existing
  if (patch === null) return undefined
  const reason = patch.reason?.trim() || undefined
  if (existing !== undefined && existing.reason === reason) return existing
  return reason === undefined
    ? { by: actor, at: now }
    : { reason, by: actor, at: now }
}

const DUE_CORRECTION_WINDOW_MS = 10 * 60 * 1000

const dueHistoryOf = (
  existing: Omit<TicketDocs.TicketDocument, "flag">,
  { due, dueReason }: TicketPatch,
  actor: string,
  now: Date
) => {
  const from = existing.due ?? null
  const history = existing.dueHistory ?? []
  if (due === undefined || due === from) return existing.dueHistory
  const setOnCreation: ReadonlyArray<DueChange> =
    from === null
      ? []
      : [
          {
            from: null,
            to: from,
            by: existing.createdBy,
            at: existing.createdAt
          }
        ]
  const last = (history.length === 0 ? setOnCreation : history).at(-1)
  const corrected =
    last !== undefined &&
    last.by === actor &&
    now.getTime() - last.at.getTime() <= DUE_CORRECTION_WINDOW_MS
      ? last
      : null
  const start = corrected === null ? from : corrected.from
  const reason =
    start === null ? undefined : dueReason?.trim() || corrected?.reason
  const kept = corrected === null ? history : history.slice(0, -1)
  if (start === due) return uniqueOrUndefined(kept)
  const change = { from: start, to: due, by: actor, at: now }
  return [
    ...kept,
    reason === undefined ? change : { ...change, reason }
  ] satisfies ReadonlyArray<DueChange>
}

export const clearFlagWhenFinished = (
  current: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument,
  finished: ReadonlySet<string>
) => {
  if (current.status === next.status || !finished.has(next.status)) return next
  const { flag: _flag, ...unflagged } = next
  return unflagged
}

export const applyTicketPatch = (
  { flag: currentFlag, ...existing }: TicketDocs.TicketDocument,
  patch: TicketPatch,
  actor: string,
  now: Date
) => {
  const flag = flagOf(currentFlag, patch.flag, actor, now)
  const next: Types.Mutable<TicketDocs.TicketDocument> = {
    ...existing,
    title: patch.title ?? existing.title,
    status: patch.status ?? existing.status,
    type: patch.type === undefined ? existing.type : patch.type,
    parent:
      patch.parent === undefined
        ? existing.parent
        : (patch.parent ?? undefined),
    priority: patch.priority ?? existing.priority,
    estimate:
      patch.estimate === undefined
        ? existing.estimate
        : (patch.estimate ?? undefined),
    due: patch.due === undefined ? existing.due : (patch.due ?? undefined),
    dueHistory: dueHistoryOf(existing, patch, actor, now),
    tags:
      patch.tags === undefined
        ? existing.tags
        : [...applyListEdit(existing.tags, patch.tags)],
    assignees:
      patch.assignees === undefined
        ? existing.assignees
        : [...applyListEdit(existing.assignees, patch.assignees)],
    blockedBy:
      patch.blockedBy === undefined
        ? existing.blockedBy
        : uniqueOrUndefined(patch.blockedBy),
    relatedTo:
      patch.relatedTo === undefined
        ? existing.relatedTo
        : uniqueOrUndefined(patch.relatedTo),
    updatedBy: actor,
    updatedAt: now,
    body: patch.body ?? existing.body
  }
  if (flag !== undefined) next.flag = flag
  return next
}

export const fieldChangesOf = (
  existing: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument
) => ({
  content:
    next.title !== existing.title ||
    next.type !== existing.type ||
    next.priority !== existing.priority ||
    next.parent !== existing.parent ||
    !Equal.equals(next.estimate, existing.estimate) ||
    next.flag !== existing.flag ||
    next.body !== existing.body ||
    listChanged(next.tags, existing.tags) ||
    listChanged(next.blockedBy ?? [], existing.blockedBy ?? []) ||
    listChanged(next.relatedTo ?? [], existing.relatedTo ?? []),
  status: next.status !== existing.status,
  assignees: listChanged(next.assignees, existing.assignees),
  due: next.due !== existing.due
})

export const isUnchanged = (change: TicketPolicy.Change) =>
  !change.content && !change.status && !change.assignees && !change.due

export const ticketChangeOf = (
  existing: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument
) => {
  const change = fieldChangesOf(existing, next)
  return isUnchanged(change) ? { ...change, content: true } : change
}

export const batchChangeOf = (changes: ReadonlyArray<TicketPolicy.Change>) => {
  const changed = changes.filter((change) => !isUnchanged(change))
  return changed.length === 0
    ? { content: true, status: false, assignees: false, due: false }
    : {
        content: changed.some((change) => change.content === true),
        status: changed.some((change) => change.status === true),
        assignees: changed.some((change) => change.assignees === true),
        due: changed.some((change) => change.due === true)
      }
}

export const breaksEpicSprintRule = (
  existing: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument,
  sprints: SprintFiles
) =>
  isEpic(next) &&
  openSprintOf(sprints, next.sprint) !== null &&
  (!isEpic(existing) || next.sprint !== existing.sprint)

const patchableKeys = [
  "title",
  "status",
  "type",
  "priority",
  "parent",
  "estimate",
  "due",
  "dueHistory",
  "tags",
  "assignees",
  "body",
  "flag",
  "rank",
  "sprint"
] as const

type PatchableKey = (typeof patchableKeys)[number]

const sameField = (
  key: PatchableKey,
  left: TicketDocs.TicketDocument,
  right: TicketDocs.TicketDocument
) => Equal.equals(left[key], right[key])

export const revertTicketPatch = (
  original: TicketDocs.TicketDocument,
  written: TicketDocs.TicketDocument,
  current: TicketDocs.TicketDocument
) => {
  const hierarchyKeys: ReadonlyArray<PatchableKey> = ["type", "parent"]
  const hierarchyReverts = hierarchyKeys.every((key) =>
    sameField(key, current, written)
  )
  const reverted = new Set(
    patchableKeys.filter(
      (key) =>
        !sameField(key, written, original) &&
        sameField(key, current, written) &&
        (hierarchyReverts || !hierarchyKeys.includes(key))
    )
  )
  if (reverted.size === 0) return null
  const pick = <K extends PatchableKey>(key: K) =>
    reverted.has(key) ? original[key] : current[key]
  const { flag: _flag, ...unflagged } = current
  const flag = pick("flag")
  const restored: Types.Mutable<TicketDocs.TicketDocument> = {
    ...unflagged,
    title: pick("title"),
    status: pick("status"),
    type: pick("type"),
    priority: pick("priority"),
    parent: pick("parent"),
    estimate: pick("estimate"),
    due: pick("due"),
    dueHistory: pick("dueHistory"),
    tags: pick("tags"),
    assignees: pick("assignees"),
    body: pick("body"),
    rank: pick("rank"),
    sprint: pick("sprint")
  }
  if (flag !== undefined) restored.flag = flag
  if (current.updatedAt.getTime() !== written.updatedAt.getTime()) {
    return restored
  }
  return {
    ...restored,
    updatedAt: original.updatedAt,
    updatedBy: original.updatedBy
  }
}

export const rebaseTicketPatch = (
  original: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument,
  current: TicketDocs.TicketDocument
) => {
  const changed = new Set(
    patchableKeys.filter((key) => !sameField(key, next, original))
  )
  const pick = <K extends PatchableKey>(key: K) =>
    changed.has(key) ? next[key] : current[key]
  const { flag: _flag, ...unflagged } = current
  const flag = pick("flag")
  const stamped =
    next.updatedAt.getTime() === original.updatedAt.getTime() &&
    next.updatedBy === original.updatedBy
      ? {}
      : { updatedAt: next.updatedAt, updatedBy: next.updatedBy }
  const rebased: Types.Mutable<TicketDocs.TicketDocument> = {
    ...unflagged,
    ...stamped,
    title: pick("title"),
    status: pick("status"),
    type: pick("type"),
    priority: pick("priority"),
    parent: pick("parent"),
    estimate: pick("estimate"),
    due: pick("due"),
    dueHistory: pick("dueHistory"),
    tags: pick("tags"),
    assignees: pick("assignees"),
    body: pick("body"),
    rank: pick("rank"),
    sprint: pick("sprint")
  }
  if (flag !== undefined) rebased.flag = flag
  return rebased
}

export const hierarchyChangeOf = (
  existing: TicketDocs.TicketDocument,
  next: TicketDocs.TicketDocument
) =>
  ({
    id: existing.id,
    fromType: existing.type,
    type: next.type,
    parent: next.parent,
    parentChanged: next.parent !== existing.parent
  }) satisfies HierarchyChange
