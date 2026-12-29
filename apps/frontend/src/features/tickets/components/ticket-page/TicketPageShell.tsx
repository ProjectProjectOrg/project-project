import { cn } from "@pp/ui/lib/utils"
import { use, type ReactNode } from "react"

import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"

const GUTTERS = {
  default:
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- centres the 64rem page while the sidebar column hangs off its right
    "gap-x-16 lg:grid-cols-[minmax(0,42rem)_18rem] lg:pl-[max(0px,calc((100%-64rem)/2))]",
  blocks:
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- the same, with the page's own gutter leaving 72px for the block handle beside a list marker
    "gap-x-10 sm:pl-14 lg:grid-cols-[minmax(0,42rem)_16rem] lg:pl-[max(3rem,calc((100%-64rem)/2))] xl:gap-x-16 xl:grid-cols-[minmax(0,42rem)_18rem]"
}

export function TicketPageShell({
  back,
  actions,
  header,
  aside,
  gutter = "default",
  children
}: Readonly<{
  back: ReactNode
  actions?: ReactNode
  header: ReactNode
  aside?: ReactNode
  gutter?: keyof typeof GUTTERS
  children: ReactNode
}>) {
  const pane = use(TicketLayoutContext) === "pane"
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
    <div
      className={cn(
        "ticket-page grid w-full grid-cols-1 gap-y-3",
        GUTTERS[gutter]
      )}
    >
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
