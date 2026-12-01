import { createFileRoute } from "@tanstack/react-router"

import { settingsPage } from "@/components/shell/settings/settingsPage"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { WorkflowSettings } from "@/features/projects/components/settings/WorkflowSettings"
import {
  countsRequest,
  ticketCounts
} from "@/features/tickets/atoms/ticketCounts"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/settings/orgs/$orgSlug/projects/$slug/workflow"
)({
  component: WorkflowSettings,
  loader: ({ context: { registry }, params: { orgSlug, slug } }) => {
    registry.mount(statusesFor(statusesRequest(orgSlug, slug)))()
    registry.mount(ticketCounts(countsRequest(orgSlug, slug, {})))()
    return settingsPage(
      m.project_settings_workflow_tab(),
      m.project_settings_workflow_description()
    )
  }
})
