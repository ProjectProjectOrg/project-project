import { ticketIndex } from "@pp/db/schema"
import {
  ESTIMATE_SIZES,
  Estimate,
  LEGACY_NO_TYPE,
  TagName,
  TicketId,
  TicketRank,
  TicketStatus,
  TypeKey,
  estimateRank
} from "@pp/shared"
import { getTableColumns } from "drizzle-orm"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import type * as TicketDocs from "./TicketDocs"
import type { TicketProject } from "./ticketProject"

export const decodeTicketId = Schema.decodeUnknownSync(TicketId)
const makeTagName = Schema.decodeUnknownSync(TagName)
const decodeEstimate = Schema.decodeUnknownOption(Estimate)
export const decodeTypeKey = Schema.decodeUnknownOption(TypeKey)

export const baseEntryColumns = getTableColumns(ticketIndex)

export type TicketIndexRow = typeof ticketIndex.$inferSelect

export const estimateFromIndex = (
  unit: (typeof ticketIndex.$inferSelect)["estimateUnit"],
  value: number | null
) => {
  if (unit === null || value === null) return null
  const candidate = Match.value(unit).pipe(
    Match.when("time", (unit) => ({ unit, minutes: value })),
    Match.when("tshirt", (unit) => ({
      unit,
      value: ESTIMATE_SIZES[value - 1]
    })),
    Match.orElse((unit) => ({ unit, value }))
  )
  return Option.getOrNull(decodeEstimate(candidate))
}

export const ticketIndexRowFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) => ({
  organizationId: project.organizationId,
  projectId: project.projectId,
  ticketId: document.id,
  title: document.title,
  status: document.status,
  type: document.type,
  priority: document.priority,
  rank: document.rank,
  estimateUnit: document.estimate?.unit ?? null,
  estimateValue: document.estimate ? estimateRank(document.estimate) : null,
  due: document.due ?? null,
  tags: [...document.tags],
  assignees: [...document.assignees],
  parent: document.parent ?? null,
  sprintId: document.sprint ?? null,
  repoId: document.branch === null ? null : (document.repo ?? null),
  movedFrom: [...(document.movedFrom ?? [])],
  branch: document.branch,
  pr: document.pr,
  prState: document.prState,
  prDraft: document.prDraft ?? false,
  prBase: document.prBase ?? null,
  lastTransitionedPr: document.lastTransitionedPr,
  ignoredBranches: [...(document.ignoredBranches ?? [])],
  archivedAt: document.archivedAt,
  flagReason: document.flag?.reason ?? null,
  flaggedBy: document.flag?.by ?? null,
  flaggedAt: document.flag?.at ?? null,
  createdBy: document.createdBy,
  createdAt: document.createdAt,
  updatedAt: document.updatedAt
})

const flagFromIndex = (
  row: Pick<
    typeof ticketIndex.$inferSelect,
    "flagReason" | "flaggedBy" | "flaggedAt"
  >
) => {
  if (row.flaggedBy === null || row.flaggedAt === null) return null
  return row.flagReason === null
    ? { by: row.flaggedBy, at: row.flaggedAt }
    : { reason: row.flagReason, by: row.flaggedBy, at: row.flaggedAt }
}

export const toGitEntry = (row: TicketIndexRow) => ({
  id: decodeTicketId(row.ticketId),
  title: row.title,
  status: TicketStatus.make(row.status),
  type: row.type === LEGACY_NO_TYPE ? null : row.type,
  priority: row.priority,
  rank: TicketRank.make(row.rank),
  estimate: estimateFromIndex(row.estimateUnit, row.estimateValue),
  due: row.due,
  tags: row.tags.map((tag) => makeTagName(tag)),
  repoId: row.repoId,
  branch: row.branch,
  pr: row.pr,
  prState: row.prState,
  prDraft: row.prDraft,
  prBase: row.prBase,
  lastTransitionedPr: row.lastTransitionedPr,
  ignoredBranches: row.ignoredBranches,
  branchDeletedAt: row.branchDeletedAt,
  checks: row.checks,
  checksHeadSha: row.checksHeadSha,
  checksUpdatedAt: row.checksUpdatedAt,
  assignees: row.assignees,
  flag: flagFromIndex(row),
  archivedAt: row.archivedAt,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt
})

export const ticketBranchRowsFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) =>
  (document.stack ?? []).map((layer, position) => ({
    projectId: project.projectId,
    ticketId: document.id,
    branch: layer.branch,
    position,
    base: layer.base ?? null,
    pr: layer.pr ?? null,
    prState: layer.prState ?? null,
    prDraft: layer.prDraft ?? false,
    landed: layer.landed ?? false
  }))

export const ticketRelationRowsFor = (
  project: TicketProject,
  document: TicketDocs.TicketDocument
) => {
  const edges = [
    ...(document.blockedBy ?? []).map((to) => ({
      to,
      kind: "blocked_by" as const
    })),
    ...(document.relatedTo ?? []).map((to) => ({
      to,
      kind: "related" as const
    })),
    ...(document.duplicateOf === undefined
      ? []
      : [{ to: document.duplicateOf, kind: "duplicate_of" as const }])
  ]
  const seen = new Set<string>()
  return edges.flatMap(({ to, kind }) => {
    const key = `${kind}:${to}`
    if (to === document.id || seen.has(key)) return []
    seen.add(key)
    return [
      {
        projectId: project.projectId,
        fromTicketId: document.id,
        toTicketId: to,
        kind
      }
    ]
  })
}
