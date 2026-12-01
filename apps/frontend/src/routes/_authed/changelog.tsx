import { createFileRoute } from "@tanstack/react-router"

import { Crumb } from "@/components/shell/crumb"
import { instanceChangelog } from "@/features/instance/atoms/instance"
import { ChangelogPage } from "@/features/instance/components/ChangelogPage"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/_authed/changelog")({
  component: ChangelogPage,
  loader: ({ context: { registry } }) => {
    registry.mount(instanceChangelog)()
    return {
      crumb: Crumb.static({ label: m.chrome_whats_new_title() })
    }
  }
})
