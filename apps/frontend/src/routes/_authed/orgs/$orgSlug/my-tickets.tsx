import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { currentUserId } from "@/features/auth/atoms/auth"
import { MyTicketsPage } from "@/features/dashboard/components/MyTicketsPage"
import { readMyTicketsView } from "@/features/dashboard/hooks/useMyTicketsView"
import { preloadMyTickets } from "@/features/dashboard/lib/preloadDashboard"
import { m } from "@/paraglide/messages"

const MyTicketsSearch = Schema.Struct({
  view: Schema.optional(Schema.Literals(["list", "board"])),
  q: Schema.optional(Schema.String)
})

export const Route = createFileRoute("/_authed/orgs/$orgSlug/my-tickets")({
  component: MyTicketsPage,
  validateSearch: Schema.toStandardSchemaV1(MyTicketsSearch),
  loaderDeps: ({ search }) => ({ view: search.view, q: search.q }),
  loader: ({ context: { registry }, params: { orgSlug }, deps }) => {
    const { grouping, finished } = readMyTicketsView(
      registry.get(currentUserId) ?? "",
      orgSlug
    )
    preloadMyTickets(
      registry,
      orgSlug,
      { q: deps.q ?? "", finished },
      deps.view ?? "list",
      grouping
    )
    return {
      crumb: [
        Crumb.org({ orgSlug }),
        Crumb.static({
          label: m.chrome_sidebar_my_tickets(),
          to: "/orgs/$orgSlug/my-tickets",
          params: { orgSlug }
        })
      ]
    }
  }
})
