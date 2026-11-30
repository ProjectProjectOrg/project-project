import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { ItemList } from "@pp/ui/item-list"
import { ListHoverScope } from "@pp/ui/list-row"
import { getRouteApi } from "@tanstack/react-router"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { use, useMemo } from "react"

import { PageContainer, PageHeader } from "@/components/shell/Page"
import { DashboardGitSync } from "@/features/dashboard/components/DashboardGitSync"
import { MyTicketsSection } from "@/features/dashboard/components/DashboardSections"
import { MyTicketsToolbar } from "@/features/dashboard/components/MyTicketsToolbar"
import {
  ProjectChipShown,
  useMyTicketsView
} from "@/features/dashboard/hooks/useMyTicketsView"
import { warmMyTickets } from "@/features/dashboard/lib/preloadDashboard"
import {
  myTicketBoard,
  myTicketsRequest
} from "@/features/tickets/atoms/myTickets"
import { TicketListKeyboard } from "@/features/tickets/components/ticket-list/ListKeyboard"
import { TicketRowControls } from "@/features/tickets/components/ticket-list/RowControls"
import { DisplayPropertiesScope } from "@/features/tickets/hooks/useDisplayProperties"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/orgs/$orgSlug/my-tickets")

function OpenSummary({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const board = useAtomValue(myTicketBoard(myTicketsRequest(orgSlug)))
  if (!AsyncResult.isSuccess(board)) return null
  const { tickets, projects } = board.value.open
  return (
    <p>
      {tickets === 0
        ? m.org_dashboard_nothing_open()
        : m.org_dashboard_open_summary({ tickets, projects })}
    </p>
  )
}

// My tickets keeps its own display properties, not each project's.
const DISPLAY_SCOPE_HIDDEN = [
  "related",
  "duplicates",
  "tags",
  "assignee"
] as const

export function MyTicketsPage() {
  const { orgSlug } = routeApi.useParams()
  const display = useMemo(
    () => ({ name: `${orgSlug}/my-tickets`, hidden: DISPLAY_SCOPE_HIDDEN }),
    [orgSlug]
  )
  return (
    <DisplayPropertiesScope value={display}>
      <MyTickets orgSlug={orgSlug} />
    </DisplayPropertiesScope>
  )
}

function MyTickets({ orgSlug }: Readonly<{ orgSlug: string }>) {
  const { view = "list", q = "" } = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const options = useMyTicketsView(orgSlug)
  const scope = { q, finished: options.finished }
  const registry = use(RegistryContext)
  return (
    <PageContainer className="gap-3">
      <PageHeader>
        <h1>{m.chrome_sidebar_my_tickets()}</h1>
        <OpenSummary orgSlug={orgSlug} />
      </PageHeader>
      <ItemList.Toolbar>
        <MyTicketsToolbar
          onWarmFinished={() =>
            warmMyTickets(
              registry,
              orgSlug,
              { q, finished: !options.finished },
              view,
              options.grouping
            )
          }
          q={q}
          onSearch={(next) =>
            void navigate({
              search: (prev) => ({ ...prev, q: next }),
              replace: true
            })
          }
          view={view}
          onViewChange={(next) =>
            void navigate({ search: (prev) => ({ ...prev, view: next }) })
          }
          options={options}
        />
      </ItemList.Toolbar>
      <ProjectChipShown value={options.project}>
        <TicketListKeyboard>
          <ListHoverScope>
            <TicketRowControls>
              <MyTicketsSection
                orgSlug={orgSlug}
                view={view}
                grouping={options.grouping}
                scope={scope}
              />
            </TicketRowControls>
          </ListHoverScope>
        </TicketListKeyboard>
      </ProjectChipShown>
      <ItemList.ScrollFloor />
      <DashboardGitSync orgSlug={orgSlug} />
    </PageContainer>
  )
}
