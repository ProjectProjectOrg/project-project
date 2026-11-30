import { createFileRoute } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { EverhourAccountPage } from "@/features/everhour/components/EverhourAccountPage"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute(
  "/_authed/settings/profile/connections/everhour"
)({
  component: EverhourAccountPage,
  loader: () => ({ crumb: Crumb.static({ label: m.profile_everhour_title() }) })
})
