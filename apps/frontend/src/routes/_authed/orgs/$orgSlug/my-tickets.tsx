import { createFileRoute } from "@tanstack/react-router"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

import { Crumb } from "@/components/shell/crumb"
import { MyTicketsPage } from "@/features/dashboard/components/MyTicketsPage"
import { preloadMyTickets } from "@/features/dashboard/lib/preloadDashboard"
import { m } from "@/paraglide/messages"

const MyTicketsSearch = Schema.Struct({
  view: Schema.optional(Schema.Literals(["list", "board"])),
  q: Schema.optional(Schema.String)
})

export const Route = createFileRoute("/_authed/orgs/$orgSlug/my-tickets")({
  component: MyTicketsPage,
  validateSearch: Schema.toStandardSchemaV1(MyTicketsSearch),
  loader: async ({
    context: { registry },
    params: { orgSlug },
    abortController
  }) => {
    await Effect.runPromiseExit(preloadMyTickets(registry, orgSlug), {
      signal: abortController.signal
    })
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
