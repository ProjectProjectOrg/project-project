import { createFileRoute } from "@tanstack/react-router"
import * as Schema from "effect/Schema"

import {
  sprintList,
  sprintListRequest
} from "@/features/sprints/atoms/sprintList"
import { CurrentSprintRedirect } from "@/features/sprints/components/CurrentSprintRedirect"
import { SprintSearch } from "@/features/tickets/lib/ticketSearch"

export const Route = createFileRoute(
  "/_authed/orgs/$orgSlug/projects/$slug/_projectHeader/sprints/current"
)({
  component: CurrentSprintRedirect,
  validateSearch: Schema.toStandardSchemaV1(SprintSearch),
  loader: ({ context: { registry }, params: { orgSlug, slug } }) => {
    registry.mount(sprintList(sprintListRequest(orgSlug, slug)))()
  }
})
