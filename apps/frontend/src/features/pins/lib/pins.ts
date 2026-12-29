import {
  PinOrderKey,
  type DocId,
  type PinKind,
  type PinnedDoc,
  type PinnedTicket,
  type PinnedSprint,
  PinTarget,
  SidebarPin,
  type ViewDefinition
} from "@pp/shared"
import * as Match from "effect/Match"
import * as Schema from "effect/Schema"
import { generateKeyBetween } from "fractional-indexing"

import { movedItem } from "@/lib/orderKey"

export type PinRef = Readonly<{
  projectSlug: string | null
  _tag: PinKind
  ref: string
}>

export type RowPrediction =
  | Readonly<{ ticket: PinnedTicket }>
  | Readonly<{ sprint: PinnedSprint }>
  | Readonly<{ doc: PinnedDoc }>

export type PinPrediction = RowPrediction | Readonly<{ view: ViewDefinition }>

export type PinItem = Omit<PinRef, "projectSlug">

const decodeOrderKey = Schema.decodeSync(PinOrderKey)

export const pinKey = (pin: PinRef) =>
  `${pin.projectSlug}:${pin._tag}:${pin.ref}`

export const samePin = (a: PinRef, b: PinRef) =>
  a.projectSlug === b.projectSlug && a._tag === b._tag && a.ref === b.ref

export const pinsIn = (
  pins: ReadonlyArray<SidebarPin>,
  projectSlug: string | null
) => pins.filter((pin) => pin.projectSlug === projectSlug)

export const docPins = (pins: ReadonlyArray<SidebarPin>) =>
  pins.filter(SidebarPin.isAnyOf(["doc"]))

const compareBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const comparePins = (a: SidebarPin, b: SidebarPin) =>
  compareBytes(a.projectSlug ?? "", b.projectSlug ?? "") ||
  compareBytes(a.orderKey, b.orderKey) ||
  compareBytes(a._tag, b._tag) ||
  compareBytes(a.ref, b.ref)

export const withPin = (pins: ReadonlyArray<SidebarPin>, pin: SidebarPin) =>
  [...pins.filter((each) => !samePin(each, pin)), pin].toSorted(comparePins)

export const withoutPin = (pins: ReadonlyArray<SidebarPin>, target: PinRef) =>
  pins.filter((pin) => !samePin(pin, target))

export const withoutDocPin = (pins: ReadonlyArray<SidebarPin>, id: DocId) =>
  pins.filter((pin) => !(SidebarPin.isAnyOf(["doc"])(pin) && pin.ref === id))

const topOrderKey = (
  pins: ReadonlyArray<SidebarPin>,
  projectSlug: string | null
) =>
  decodeOrderKey(
    generateKeyBetween(null, pinsIn(pins, projectSlug)[0]?.orderKey ?? null)
  )

export const withPredictedDocPin = (
  pins: ReadonlyArray<SidebarPin>,
  id: DocId,
  doc: PinnedDoc
) => {
  const projectSlug =
    doc.space.kind === "project" ? doc.space.projectSlug : null
  return withPin(
    pins,
    SidebarPin.cases.doc.make({
      projectSlug,
      ref: id,
      orderKey: topOrderKey(pins, projectSlug),
      doc
    })
  )
}

export const predictPin = (
  pins: ReadonlyArray<SidebarPin>,
  projectSlug: string,
  payload: PinTarget,
  prediction: PinPrediction
) => {
  const orderKey = topOrderKey(pins, projectSlug)
  if (PinTarget.isAnyOf(["ticket"])(payload) && "ticket" in prediction)
    return SidebarPin.cases.ticket.make({
      projectSlug,
      ref: payload.ref,
      orderKey,
      ticket: prediction.ticket
    })
  if (PinTarget.isAnyOf(["sprint"])(payload) && "sprint" in prediction)
    return SidebarPin.cases.sprint.make({
      projectSlug,
      ref: payload.ref,
      orderKey,
      sprint: prediction.sprint
    })
  if (PinTarget.isAnyOf(["view"])(payload) && "view" in prediction)
    return SidebarPin.cases.view.make({
      projectSlug,
      ref: payload.ref,
      orderKey,
      view: prediction.view
    })
  if (PinTarget.isAnyOf(["doc"])(payload) && "doc" in prediction)
    return SidebarPin.cases.doc.make({
      projectSlug,
      ref: payload.ref,
      orderKey,
      doc: prediction.doc
    })
  return null
}

export const withPredictedPin = (
  pins: ReadonlyArray<SidebarPin>,
  projectSlug: string,
  payload: PinTarget,
  prediction: PinPrediction
) => {
  const pin = predictPin(pins, projectSlug, payload, prediction)
  return pin === null ? pins : withPin(pins, pin)
}

export const movedPin = (
  pins: ReadonlyArray<SidebarPin>,
  order: ReadonlyArray<string>
) => {
  const move = movedItem(pins, pinKey, order)
  return move === null
    ? null
    : { pin: move.item, orderKey: decodeOrderKey(move.orderKey) }
}

export const withOrderKey = (
  pins: ReadonlyArray<SidebarPin>,
  target: PinRef,
  orderKey: PinOrderKey
) => {
  const pin = pins.find((each) => samePin(each, target))
  return pin === undefined ? pins : withPin(pins, { ...pin, orderKey })
}

export type PinNode<Row> = Readonly<{
  row: Row
  children: ReadonlyArray<PinNode<Row>>
}>

type TicketLink = Readonly<{ id: string; parent: string | null }>

// The rows as a tree: a ticket's row goes under the row of the ticket (or
// epic) it sits under when that row is in the list too, pinned or live; the
// rest stay at the top. Order is kept at every level.
export const nestPins = <Row>(
  rows: ReadonlyArray<Row>,
  ticketOf: (row: Row) => TicketLink | null
) => {
  const byTicket = new Map<string, Row>()
  for (const row of rows) {
    const ticket = ticketOf(row)
    if (ticket !== null && !byTicket.has(ticket.id))
      byTicket.set(ticket.id, row)
  }
  const parentOf = (row: Row) => {
    const parent = ticketOf(row)?.parent
    return parent == null ? undefined : byTicket.get(parent)
  }
  // A row whose parents lead back to it (data mid-update) stays at the top.
  const nests = (row: Row) => {
    let parent = parentOf(row)
    for (let step = 0; parent !== undefined && step < rows.length; step++) {
      if (parent === row) return false
      parent = parentOf(parent)
    }
    return parentOf(row) !== undefined && parent === undefined
  }
  const children = new Map<Row, Row[]>()
  const top: Row[] = []
  for (const row of rows) {
    const parent = nests(row) ? parentOf(row) : undefined
    if (parent === undefined) top.push(row)
    else children.set(parent, [...(children.get(parent) ?? []), row])
  }
  const node: (row: Row) => PinNode<Row> = (row) => ({
    row,
    children: (children.get(row) ?? []).map(node)
  })
  return top.map(node)
}

export const ticketLinkOf = (display: PinPrediction) =>
  "ticket" in display
    ? { id: display.ticket.id, parent: display.ticket.parent ?? null }
    : null

export const predictionOf = (pin: SidebarPin) =>
  Match.value(pin).pipe(
    Match.tagsExhaustive({
      ticket: ({ ticket }) => ({ ticket }) satisfies PinPrediction,
      sprint: ({ sprint }) => ({ sprint }) satisfies PinPrediction,
      view: ({ view }) => ({ view }) satisfies PinPrediction,
      personalView: ({ view }) => ({ view }) satisfies PinPrediction,
      doc: ({ doc }) => ({ doc }) satisfies PinPrediction
    })
  )

// One row of the Pinned list: a pin, or the live row for what you're viewing.
export type PinRowSpec = Readonly<{
  key: string
  target: PinItem
  display: PinPrediction
  // The pin itself, when pinned (for reordering).
  pin: SidebarPin | null
  active: boolean
  highlight?: boolean
  onPinned?: () => void
}>

// The pins at the top of a tree, in order: what the list reorders.
export const topPins = (nodes: ReadonlyArray<PinNode<PinRowSpec>>) =>
  nodes.flatMap((node) => (node.row.pin === null ? [] : [node.row.pin]))
