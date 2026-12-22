import {
  EPIC_TYPE,
  estimateRank,
  noDueSortValue,
  padNumericIdSort,
  TicketId,
  TicketRank,
  type EstimationMode,
  type GroupId,
  type QuickCreateTicketInput,
  type TicketParent,
  type TagName,
  type Ticket,
  type TicketFilter,
  type TicketListQuery,
  type TicketListRow,
  type TicketPosition,
  type TicketPriority,
  type TicketSort,
  type TicketStatus
} from "@pp/shared"

import type {
  TicketEdit,
  TicketPrediction
} from "@/features/tickets/lib/ticketPatch"
import { compareCodePoints } from "@/lib/orderKey"

import { PRIORITY_META } from "./priorityMeta"
import { applyTicketPatch } from "./ticketPatch"
import { predictRank } from "./ticketRank"

export type TicketRow = Readonly<{
  ticket: Ticket
  /** React key. Equals the ticket id except for rows created in this session. */
  key: string
  /** Server sort position, or the matching local position while an edit is pending. */
  orderKey: string | null
  pending: boolean
}>

export type TicketRowPage = Readonly<{
  items: ReadonlyArray<TicketRow>
  nextCursor: string | null
}>

export type QueryWithView = TicketListQuery & Readonly<{ view?: unknown }>

const withoutUnsetFields = <A extends object>(value: A) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fromEntries drops key types; only undefined fields are removed
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined)
  ) as A

export const ticketListQueryOf = (query: QueryWithView) => {
  const { view: _view, ...rest } = query
  return withoutUnsetFields(rest)
}

export const withoutEpics = <Q extends TicketFilter>(query: Q) =>
  query.excludeType?.includes(EPIC_TYPE)
    ? query
    : { ...query, excludeType: [...(query.excludeType ?? []), EPIC_TYPE] }

export const withoutEpicsByDefault = <Q extends TicketFilter>(query: Q) =>
  query.type?.length ? query : withoutEpics(query)

export const viewQuery = (query: QueryWithView) =>
  withoutEpicsByDefault(ticketListQueryOf(query))

export const toRow = (row: TicketListRow) =>
  ({
    ticket: row.ticket,
    key: row.ticket.id,
    orderKey: row.orderKey,
    pending: false
  }) satisfies TicketRow

export const dedupeById = (rows: ReadonlyArray<TicketRow>) => {
  const seen = new Set<string>()
  const out: Array<TicketRow> = []
  for (const row of rows) {
    if (seen.has(row.ticket.id)) continue
    seen.add(row.ticket.id)
    out.push(row)
  }
  return out
}

export const withCreatedKeys = (
  rows: ReadonlyArray<TicketRow>,
  createdKeys: ReadonlyMap<TicketId, string>
) =>
  dedupeById(rows).map((row) => ({
    ...row,
    key: createdKeys.get(row.ticket.id) ?? row.key
  }))

export const insertByOrderKey = (
  items: ReadonlyArray<TicketRow>,
  row: TicketRow,
  dir: TicketSort["dir"]
) => {
  const orderKey = row.orderKey
  if (orderKey === null) return [row, ...items]
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const candidate = items[middle].orderKey
    const sortsBefore =
      candidate === null ||
      (dir === "asc"
        ? compareCodePoints(candidate, orderKey) < 0
        : compareCodePoints(candidate, orderKey) > 0)
    if (sortsBefore) low = middle + 1
    else high = middle
  }
  return [...items.slice(0, low), row, ...items.slice(low)]
}

export const patchesSortedField = (
  patch: TicketEdit,
  key: TicketSort["key"]
) => {
  if (key === "updated") return true
  if (key === "manual") return patch.position !== undefined
  if (key === "title") return patch.title !== undefined
  if (key === "priority") return patch.priority !== undefined
  if (key === "estimate") return patch.estimate !== undefined
  if (key === "due") return patch.due !== undefined
  return false
}

export const localOrderKey = (ticket: Ticket, sort: TicketSort) => {
  let value: string
  switch (sort.key) {
    case "manual":
      value = ticket.rank
      break
    case "id":
      value = padNumericIdSort(ticket.id) ?? ticket.id
      break
    case "created":
      value = ticket.createdAt.toISOString()
      break
    case "updated":
      value = ticket.updatedAt.toISOString()
      break
    case "title":
      value = ticket.title.toLowerCase()
      break
    case "priority":
      value = String(PRIORITY_META[ticket.priority].ordinal + 1).padStart(
        2,
        "0"
      )
      break
    case "estimate":
      value = String(
        ticket.estimate === null ? 0 : estimateRank(ticket.estimate)
      ).padStart(6, "0")
      break
    case "due":
      value = ticket.due ?? noDueSortValue(sort.dir)
      break
  }
  return `${value}\u0000${ticket.id}`
}

export const placeholderId = (
  taken: ReadonlyArray<TicketRow>,
  prefix: string
) => {
  const used = new Set(taken.map((row) => row.ticket.id))
  let n = 999999
  while (used.has(TicketId.make(`${prefix}-${n}`))) n++
  return TicketId.make(`${prefix}-${n}`)
}

export type TypePrediction = Readonly<{
  priority: TicketPriority | null
  tags: ReadonlyArray<TagName>
}>

export type QuickCreatePrediction = Partial<TypePrediction> &
  Readonly<{
    clientId: string
    createdBy: string
    projectPrefix: string
    estimation: EstimationMode
  }>

export type QuickCreateInput = Readonly<{
  payload: Omit<QuickCreateTicketInput, "parent">
  parent?: TicketParent
  // Added to this sprint before the list refetches, so the ticket shows up
  // in its sprint straight away instead of moving there after.
  sprint?: GroupId
  prediction: QuickCreatePrediction
  inPlace?: boolean
}>

export const quickCreatePayload = ({ payload, parent }: QuickCreateInput) =>
  parent === undefined ? payload : { ...payload, parent: parent.id }

const PREDICTED_TOP_RANK = TicketRank.make(" ")

export const predictedTicket = (
  input: QuickCreateInput,
  id: TicketId,
  status: TicketStatus,
  now: Date
) =>
  ({
    id,
    title: input.payload.title,
    status,
    type: input.payload.type ?? null,
    priority: input.prediction.priority ?? "med",
    rank: PREDICTED_TOP_RANK,
    estimate: null,
    due: null,
    flag: null,
    tags: input.prediction.tags ?? [],
    branch: null,
    pr: null,
    prState: null,
    lastTransitionedPr: null,
    gitState: { tag: "no_branch", baseBranch: "" },
    assignees: [],
    parent: input.parent ?? null,
    archivedAt: null,
    createdBy: input.prediction.createdBy,
    createdAt: now,
    updatedAt: now
  }) satisfies Ticket

export const placeholderRow = (
  input: QuickCreateInput,
  taken: ReadonlyArray<TicketRow>,
  status: TicketStatus,
  now: Date
) =>
  ({
    ticket: predictedTicket(
      input,
      placeholderId(taken, input.prediction.projectPrefix),
      status,
      now
    ),
    key: input.prediction.clientId,
    orderKey: null,
    pending: true
  }) satisfies TicketRow

export const patchTicketRow = (
  row: TicketRow,
  patch: TicketPrediction,
  sort: TicketSort,
  now: Date
) => {
  const patched = applyTicketPatch(row.ticket, patch)
  if (patch.relation !== undefined) return { ...row, ticket: patched }
  const ticket = { ...patched, updatedAt: now }
  return {
    ...row,
    ticket,
    orderKey: patchesSortedField(patch, sort.key)
      ? localOrderKey(ticket, sort)
      : row.orderKey
  }
}

export const placeCreatedRow = (
  items: ReadonlyArray<TicketRow>,
  row: TicketRow,
  position: TicketPosition | undefined,
  sort: TicketSort
) => {
  if (position === undefined || sort.key !== "manual") return [row, ...items]
  const rank = predictRank(
    items.map((item) => item.ticket),
    row.ticket.id,
    position
  )
  if (rank === null) return [row, ...items]
  const ticket = { ...row.ticket, rank }
  return insertByOrderKey(
    items,
    { ...row, ticket, orderKey: localOrderKey(ticket, sort) },
    sort.dir
  )
}
