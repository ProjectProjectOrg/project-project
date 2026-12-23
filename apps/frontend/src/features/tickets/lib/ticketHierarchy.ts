import { isEpic, canHoldChildren, type Ticket } from "@pp/shared"

export function ticketHierarchy(ticket: Pick<Ticket, "type" | "parent">) {
  return {
    subTicketOf:
      ticket.parent !== null && !isEpic(ticket.parent) ? ticket.parent : null,
    holdsChildren: canHoldChildren(ticket, ticket.parent)
  }
}
