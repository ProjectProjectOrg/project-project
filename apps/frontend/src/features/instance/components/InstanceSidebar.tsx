import { Users } from "@pp/ui/icons"
import { SidebarBack } from "@pp/ui/sidebar"
import { useRouter } from "@tanstack/react-router"

import {
  SettingsRailLink,
  SettingsRailNav
} from "@/components/shell/settings/SettingsRail"
import { SettingsGroup } from "@/components/shell/settings/SettingsSidebar"
import { m } from "@/paraglide/messages"

export function InstanceSidebar({
  orgSlug,
  backHref
}: Readonly<{ orgSlug: string | null; backHref: string | null }>) {
  const router = useRouter()
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-2">
      <SidebarBack
        label={m.chrome_sidebar_back_to_app()}
        className="mx-0"
        onClick={() =>
          void router.navigate({
            href: backHref ?? (orgSlug ? `/orgs/${orgSlug}` : "/")
          })
        }
      />
      <SettingsRailNav>
        <SettingsGroup label={m.instance_sidebar_heading()}>
          <SettingsRailLink
            index={0}
            to="/instance"
            icon={Users}
            label={m.instance_accounts_title()}
          />
        </SettingsGroup>
      </SettingsRailNav>
    </div>
  )
}
