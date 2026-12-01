import { use } from "react"
import { createPortal } from "react-dom"

import { LoaderOverlay } from "@/components/shell/LoaderOverlay"
import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"
import { TicketPageSkeleton } from "@/features/tickets/components/ticket-page/TicketPageSkeleton"

export function TicketPageLoading() {
  const pane = use(TicketLayoutContext) === "pane"
  return pane ? (
    <div className="px-4">
      <TicketPageSkeleton />
    </div>
  ) : (
    createPortal(<LoaderOverlay active />, document.body)
  )
}
