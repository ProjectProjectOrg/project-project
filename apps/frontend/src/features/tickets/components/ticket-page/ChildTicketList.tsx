import { useAtomValue } from "@effect/atom-react"
import type { Member, Ticket } from "@pp/shared"
import { ItemList } from "@pp/ui/item-list"
import { listGridClassName } from "@pp/ui/list-row"
import * as Result from "effect/reactivity/AsyncResult"
import { use } from "react"

import { ErrorPage } from "@/components/shell/ErrorPage"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import {
  bulkUpdateChildTickets,
  childTicketUpdates,
  childTickets,
  childTicketsRequest
} from "@/features/tickets/atoms/childTickets"
import { Row } from "@/features/tickets/components/ticket-list/Row"
import { RowSettings } from "@/features/tickets/components/ticket-list/RowSettings"
import {
  SelectionOrder,
  TicketSelectionProvider
} from "@/features/tickets/components/ticket-list/TicketSelection"
import { TicketViewSourceContext } from "@/features/tickets/hooks/ticketViewSource"
import type { TicketNavigationSearch } from "@/features/tickets/lib/ticketSearch"
import { selectionKey } from "@/features/tickets/lib/ticketSelection"
import { useStableValue } from "@/hooks/useStableValue"

import { TicketLayoutContext } from "./ticketLayout"

type Parent = Pick<Ticket, "id" | "title" | "type">

export function ChildTicketList({
  parent,
  members,
  editable
}: Readonly<{
  parent: Parent
  members: ReadonlyArray<Member>
  editable: boolean
}>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = childTicketsRequest(orgSlug, slug, parent.id)
  const result = useAtomValue(childTickets(req))
  const pane = use(TicketLayoutContext) === "pane"
  const viewSource = useStableValue<TicketNavigationSearch>({
    from: "parent",
    parentId: parent.id
  })

  return (
    <div className="flex flex-col gap-1">
      {Result.matchWithError(result, {
        onInitial: () => null,
        onError: (error) => <ErrorPage error={error} contained />,
        onDefect: (defect) => <ErrorPage error={defect} contained />,
        onSuccess: ({ value }) => {
          const row = (index: number) => (
            <Row
              key={value[index].key}
              update={childTicketUpdates(req)}
              titleVariant="quiet"
              ticket={value[index].ticket}
              members={members}
              contextParent={parent.id}
              pending={value[index].pending}
              editable={editable}
            />
          )
          return (
            <TicketSelectionProvider resetKey={parent.id}>
              <SelectionOrder
                entries={value.flatMap(({ ticket, pending }) =>
                  pending
                    ? []
                    : [
                        {
                          key: selectionKey(slug, ticket.id),
                          ticket,
                          remove: childTicketUpdates(req).remove,
                          bulk: bulkUpdateChildTickets(req)
                        }
                      ]
                )}
              >
                <TicketViewSourceContext value={viewSource}>
                  <RowSettings>
                    {pane ? (
                      <div className={listGridClassName}>
                        {value.map((_, index) => row(index))}
                      </div>
                    ) : (
                      <ItemList.Rows
                        rowKeys={value.map(({ ticket }) => ticket.id)}
                        renderKeys={value.map(({ key }) => key)}
                        navigable={(index) => !value[index].pending}
                      >
                        {row}
                      </ItemList.Rows>
                    )}
                  </RowSettings>
                </TicketViewSourceContext>
              </SelectionOrder>
            </TicketSelectionProvider>
          )
        }
      })}
    </div>
  )
}
