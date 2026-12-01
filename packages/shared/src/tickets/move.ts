import * as Schema from "effect/Schema"

import {
  formatTicketMentionId,
  parseTicketMentionId,
  rewriteTicketMentions,
  type TicketMentionTarget
} from "../comments/mentions"
import type { Estimate, EstimationMode } from "../estimates/Estimate"
import { TypeKey } from "../library/LibraryKey"
import { Slug } from "../projects/Project"
import { t3CodeAssigneeOwner } from "../t3code/T3Code"
import { TagName } from "../tags/Tag"
import { isEpicType } from "./hierarchy"
import { TicketId, TicketStatus } from "./Ticket"

export const MoveTicketInput = Schema.Struct({
  toProject: Slug.annotate({
    description:
      "The slug of the project to move the ticket to, in the same organization (`list_projects`)."
  }),
  status: Schema.optional(TicketStatus).annotate({
    description:
      "A status slug of the destination project (`list_statuses` there). Omit to keep the current status when the destination has it, or its first status otherwise."
  })
})
export type MoveTicketInput = typeof MoveTicketInput.Type

export const MoveDrops = Schema.Struct({
  type: Schema.NullOr(TypeKey).annotate({
    description:
      "The type the destination doesn't have, so the moved ticket has no type; null when the type was kept."
  }),
  tags: Schema.Array(TagName),
  assignees: Schema.Array(Schema.String),
  estimate: Schema.Boolean
})
export type MoveDrops = typeof MoveDrops.Type

export const MovedTicket = Schema.Struct({
  from: TicketId,
  to: TicketId,
  dropped: MoveDrops
})
export type MovedTicket = typeof MovedTicket.Type

export const MoveTicketResult = Schema.Struct({
  projectSlug: Slug,
  id: TicketId,
  moved: Schema.Array(MovedTicket)
})
export type MoveTicketResult = typeof MoveTicketResult.Type

export const MovedTicketLocation = Schema.Struct({
  projectSlug: Slug,
  id: TicketId
})
export type MovedTicketLocation = typeof MovedTicketLocation.Type

export const formatMovedFrom = (projectSlug: string, ticketId: string) =>
  `${projectSlug}/${ticketId}`

export type MoveDestination = Readonly<{
  statuses: ReadonlyArray<string>
  types: ReadonlySet<string>
  tags: ReadonlyArray<string>
  memberIds: ReadonlySet<string>
  estimation: EstimationMode
}>

export type MovableTicket = Readonly<{
  type: string | null
  status: string
  tags: ReadonlyArray<string>
  assignees: ReadonlyArray<string>
  estimate?: Estimate | null
}>

export type TicketMovePlan<T extends MovableTicket> = Readonly<{
  type: T["type"] | null
  status: string | null
  tags: ReadonlyArray<T["tags"][number]>
  assignees: ReadonlyArray<string>
  keepsEstimate: boolean
  dropped: Readonly<{
    type: T["type"] | null
    tags: ReadonlyArray<T["tags"][number]>
    assignees: ReadonlyArray<string>
    estimate: boolean
  }>
}>

export const defaultMoveStatus = (
  current: string,
  statuses: ReadonlyArray<string>
) => (statuses.includes(current) ? current : (statuses[0] ?? null))

export const keepsTypeIn = (type: string | null, types: ReadonlySet<string>) =>
  type === null || isEpicType(type) || types.has(type)

export const planTicketMove = <T extends MovableTicket>(
  ticket: T,
  destination: MoveDestination,
  requestedStatus?: string
) => {
  const knownTags = new Set(destination.tags)
  const hasEstimate = ticket.estimate !== undefined && ticket.estimate !== null
  const keepsEstimate =
    hasEstimate && ticket.estimate?.unit === destination.estimation
  const keepsType = keepsTypeIn(ticket.type, destination.types)
  const plan: TicketMovePlan<T> = {
    type: keepsType ? ticket.type : null,
    status:
      requestedStatus ?? defaultMoveStatus(ticket.status, destination.statuses),
    tags: ticket.tags.filter((tag) => knownTags.has(tag)),
    assignees: ticket.assignees.filter((id) =>
      destination.memberIds.has(t3CodeAssigneeOwner(id) ?? id)
    ),
    keepsEstimate,
    dropped: {
      type: keepsType ? null : ticket.type,
      tags: ticket.tags.filter((tag) => !knownTags.has(tag)),
      assignees: ticket.assignees.filter(
        (id) => !destination.memberIds.has(t3CodeAssigneeOwner(id) ?? id)
      ),
      estimate: hasEstimate && !keepsEstimate
    }
  }
  return plan
}

export type MoveMentionContext = Readonly<{
  fromProject: string
  toProject: string
  moved: ReadonlyMap<string, string>
}>

const afterMove = (
  target: TicketMentionTarget,
  context: MoveMentionContext,
  writtenIn: string
) => {
  const project = target.projectSlug ?? writtenIn
  const movedTo =
    project === context.fromProject
      ? context.moved.get(target.ticketId)
      : undefined
  return movedTo === undefined
    ? { projectSlug: project, ticketId: target.ticketId }
    : { projectSlug: context.toProject, ticketId: movedTo }
}

const relativeTo = (target: TicketMentionTarget, projectSlug: string) =>
  target.projectSlug === projectSlug ? { ...target, projectSlug: null } : target

export const rewriteMentionsInMovedTicket = (
  text: string,
  context: MoveMentionContext
) =>
  rewriteTicketMentions(text, (target) =>
    relativeTo(
      afterMove(target, context, context.fromProject),
      context.toProject
    )
  )

export const movedTicketMentionTarget = (
  target: string,
  context: MoveMentionContext
) =>
  formatTicketMentionId(
    relativeTo(
      afterMove(parseTicketMentionId(target), context, context.fromProject),
      context.toProject
    )
  )

export const rewriteMentionsOfMovedTickets = (
  text: string,
  context: MoveMentionContext,
  writtenIn: string
) =>
  rewriteTicketMentions(text, (target) => {
    const project = target.projectSlug ?? writtenIn
    return project === context.fromProject && context.moved.has(target.ticketId)
      ? relativeTo(afterMove(target, context, writtenIn), writtenIn)
      : null
  })
