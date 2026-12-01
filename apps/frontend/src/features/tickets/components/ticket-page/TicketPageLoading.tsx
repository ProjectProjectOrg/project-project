import { use } from "react"
import { createPortal } from "react-dom"

import { LoaderOverlay } from "@/components/shell/LoaderOverlay"
import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"
import { TicketPageSkeleton } from "@/features/tickets/components/ticket-page/TicketPageSkeleton"

export function TicketPageLoading() {
  const pane = use(TicketLayoutContext) === "pane"
  return pane ? (
    <TicketPageSkeleton />
  ) : (
    createPortal(<LoaderOverlay active />, document.body)
  )
}
