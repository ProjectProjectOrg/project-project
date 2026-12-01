import { use, type ReactNode } from "react"

import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"

export function TicketPageShell({
  back,
  actions,
  header,
  aside,
  children
}: Readonly<{
  back: ReactNode
  actions?: ReactNode
  header: ReactNode
  aside?: ReactNode
  children: ReactNode
}>) {
  const pane = use(TicketLayoutContext) === "pane"
  // Beside a list, `back` leads a sticky bar shaped like the list's section
  // headers, with the actions at its end, so both columns start on one line.
  if (pane)
    return (
      <div className="@container/ticket flex w-full flex-col gap-3">
        <div className="sticky top-0 z-20 -mb-1 surface-page pb-1">
          <div className="flex h-10 items-center gap-2 rounded-xl surface-muted pr-2 pl-6 [corner-shape:var(--button-corner)]">
            <div className="min-w-0 flex-1">{back}</div>
            <div className="flex items-center gap-1 [&_[data-slot=button]]:size-6 [&>*]:shrink-0">
              {actions}
            </div>
          </div>
        </div>
        <div className="ticket-page grid w-full grid-cols-1 gap-x-10 gap-y-3 px-4 @3xl/ticket:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="flex w-full max-w-[42rem] min-w-0 flex-col gap-3 @3xl/ticket:col-start-1">
            {header}
            {children}
          </div>
          {aside}
        </div>
      </div>
    )
  return (
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- centres the 64rem page while the sidebar column hangs off its right
    <div className="ticket-page grid w-full grid-cols-1 gap-x-16 gap-y-3 lg:grid-cols-[minmax(0,42rem)_18rem] lg:pl-[max(0px,calc((100%-64rem)/2))]">
      <div className="flex items-center justify-between gap-3 lg:contents">
        <div>{back}</div>
        <div className="flex items-center justify-end gap-2 lg:justify-start lg:pl-5 [&>*]:shrink-0">
          {actions}
        </div>
      </div>
      <div className="flex w-full max-w-[42rem] min-w-0 flex-col gap-3">
        {header}
        {children}
      </div>
      {aside}
    </div>
  )
}
