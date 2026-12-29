import {
  TicketBodyEdits,
  TicketId,
  UpdateTicketInput,
  type TicketBodyEdit,
  type TicketDetail,
  type TicketPriority
} from "@pp/shared"
import * as Data from "effect/Data"
import * as Schema from "effect/Schema"

import { formatDueInFull } from "@/features/tickets/lib/dueDate"
import { formatEstimate } from "@/features/tickets/lib/estimateMeta"
import {
  BUILTIN_TYPE_DEFINITIONS,
  resolveType,
  typeName
} from "@/features/tickets/lib/ticketTypes"
import { m } from "@/paraglide/messages"

import { descriptionLines } from "./description"

export type TicketChange = Data.TaggedEnum<{
  Status: Readonly<{ slug: string }>
  Priority: Readonly<{ priority: TicketPriority }>
  Assigned: Readonly<{ ids: ReadonlyArray<string> }>
  Unassigned: Readonly<{ ids: ReadonlyArray<string> }>
  Checked: Readonly<{ tasks: ReadonlyArray<string> }>
  Field: Readonly<{ verb: string; value: string }>
  Plain: Readonly<{ text: string }>
}>

export const TicketChange = Data.taggedEnum<TicketChange>()

export const TicketUpdate = Schema.Struct({
  id: TicketId,
  ...UpdateTicketInput.fields,
  edits: Schema.optional(TicketBodyEdits)
})
type TicketUpdate = typeof TicketUpdate.Type

export const decodeTicketUpdate = Schema.decodeUnknownOption(TicketUpdate)

export const createsTicket = Schema.is(
  Schema.Struct({ title: Schema.String, id: Schema.optional(Schema.Never) })
)

const fieldChange = (field: string, value: string | null) =>
  value === null || value === ""
    ? TicketChange.Plain({ text: m.tickets_card_change_cleared({ field }) })
    : TicketChange.Field({ verb: m.tickets_card_change_set({ field }), value })

const OPEN_TASK = /^(\s*[-*+]\s+)\[ \]/u

const checkedBy = (edit: TicketBodyEdit) => {
  if (edit.kind !== "replace") return []
  const before = edit.oldText.split("\n")
  const after = edit.newText.split("\n")
  const ticked = before.filter((line, index) => line !== after[index])
  const onlyTicks =
    before.length === after.length &&
    before.every(
      (line, index) =>
        line === after[index] ||
        line.replace(OPEN_TASK, "$1[x]") === after[index]
    )
  return onlyTicks
    ? descriptionLines(ticked.join("\n")).map((line) => line.text)
    : []
}

const descriptionChanges = ({ body, edits = [] }: TicketUpdate) => {
  const checked = edits.map(checkedBy)
  const tasks = checked.flat()
  return [
    ...(tasks.length > 0 ? [TicketChange.Checked({ tasks })] : []),
    ...(body !== undefined || checked.some((found) => found.length === 0)
      ? [TicketChange.Plain({ text: m.tickets_card_change_description() })]
      : [])
  ]
}

const assigneeChanges = (
  edit: TicketUpdate["assignees"],
  assignees: TicketDetail["assignees"]
) => {
  if (edit === undefined) return []
  if ("length" in edit)
    return [
      assignees.length === 0
        ? fieldChange(m.tickets_card_field_assignees(), null)
        : TicketChange.Assigned({ ids: assignees })
    ]
  const { add = [], remove = [] } = edit
  return [
    ...(add.length > 0 ? [TicketChange.Assigned({ ids: add })] : []),
    ...(remove.length > 0 ? [TicketChange.Unassigned({ ids: remove })] : [])
  ]
}

export const ticketChanges = (update: TicketUpdate, ticket: TicketDetail) => {
  const changes: Array<TicketChange> = []
  if (update.status !== undefined)
    changes.push(TicketChange.Status({ slug: ticket.status }))
  const description = descriptionChanges(update)
  changes.push(...description.filter(TicketChange.$is("Checked")))
  if (update.priority !== undefined)
    changes.push(TicketChange.Priority({ priority: ticket.priority }))
  changes.push(...assigneeChanges(update.assignees, ticket.assignees))
  if (update.title !== undefined)
    changes.push(TicketChange.Plain({ text: m.tickets_card_change_title() }))
  changes.push(...description.filter(TicketChange.$is("Plain")))
  if (update.type !== undefined)
    changes.push(
      fieldChange(
        m.tickets_activity_field_type(),
        ticket.type === null
          ? null
          : typeName(resolveType(BUILTIN_TYPE_DEFINITIONS, ticket.type))
      )
    )
  if (update.estimate !== undefined)
    changes.push(
      fieldChange(
        m.tickets_activity_field_estimate(),
        ticket.estimate === null ? null : formatEstimate(ticket.estimate)
      )
    )
  if (update.due !== undefined)
    changes.push(
      fieldChange(
        m.tickets_activity_field_due(),
        ticket.due === null ? null : formatDueInFull(ticket.due)
      )
    )
  if (update.tags !== undefined)
    changes.push(
      fieldChange(m.tickets_card_field_tags(), ticket.tags.join(", "))
    )
  if (update.parent !== undefined)
    changes.push(
      fieldChange(m.tickets_card_field_parent(), ticket.parent?.id ?? null)
    )
  if (update.blockedBy !== undefined)
    changes.push(
      fieldChange(m.tickets_card_field_blockers(), update.blockedBy.join(", "))
    )
  if (update.relatedTo !== undefined)
    changes.push(
      fieldChange(m.tickets_card_field_related(), update.relatedTo.join(", "))
    )
  if (update.sprint !== undefined)
    changes.push(
      TicketChange.Plain({
        text:
          update.sprint === null
            ? m.tickets_card_change_sprint_removed()
            : m.tickets_card_change_sprint_added()
      })
    )
  if (update.flag !== undefined)
    changes.push(
      TicketChange.Plain({
        text:
          update.flag === null
            ? m.tickets_card_change_unflagged()
            : m.tickets_card_change_flagged()
      })
    )
  if (update.position !== undefined)
    changes.push(TicketChange.Plain({ text: m.tickets_card_change_position() }))
  return changes
}
