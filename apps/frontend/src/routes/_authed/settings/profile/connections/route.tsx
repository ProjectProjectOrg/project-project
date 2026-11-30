import { createFileRoute, Outlet } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/_authed/settings/profile/connections")({
  component: Outlet,
  loader: () => ({
    crumb: Crumb.static({ label: m.profile_section_connections_title() })
  })
})
