import { createFileRoute } from "@tanstack/react-router"

import { figmaProfileAtom } from "@/features/figma/atoms/figma"
import { ConnectedAccounts } from "@/features/profile/components/ConnectedAccounts"
import { slackProfiles } from "@/features/slack/atoms/slack"
import {
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/_authed/settings/profile/connections/")({
  component: ConnectedAccounts,
  loader: ({ context: { registry } }) => {
    registry.mount(figmaProfileAtom)()
    registry.mount(slackProfiles({}))()
    registry.mount(t3codeProfileAtom(t3codeProfileRequest()))()
    return {
      page: {
        heading: m.profile_section_connections_title(),
        description: m.profile_section_connections_description()
      }
    }
  }
})
