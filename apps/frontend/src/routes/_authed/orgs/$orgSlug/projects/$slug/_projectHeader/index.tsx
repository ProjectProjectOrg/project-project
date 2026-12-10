import { createFileRoute, redirect } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import { projectHomeRedirect } from "@/features/projects/lib/projectHome"
import { BacklogSearch } from "@/features/tickets/lib/ticketSearch"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/"
)({
  component: () => null,
  beforeLoad: async ({ context: { registry }, params, search, location }) => {
    throw redirect({
      ...(await projectHomeRedirect(registry, params, search)),
      hash: location.hash,
      replace: true
    })
  },
  validateSearch: Schema.toStandardSchemaV1(BacklogSearch)
})
