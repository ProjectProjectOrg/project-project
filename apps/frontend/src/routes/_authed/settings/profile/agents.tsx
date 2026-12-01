import { createFileRoute } from "@tanstack/react-router"

import { settingsPage } from "@/components/shell/settings/settingsPage"
import {
  oauthApplicationsAtom,
  oauthApplicationsRequest
} from "@/features/oauth/atoms/oauthApplications"
import { ConnectedAgentsSection } from "@/features/oauth/components/ConnectedAgentsSection"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/_authed/settings/profile/agents")({
  component: ConnectedAgentsSection,
  loader: ({ context: { registry } }) => {
    registry.mount(oauthApplicationsAtom(oauthApplicationsRequest()))()
    return settingsPage(
      m.profile_section_connected_agents_title(),
      m.profile_section_connected_agents_description()
    )
  }
})
