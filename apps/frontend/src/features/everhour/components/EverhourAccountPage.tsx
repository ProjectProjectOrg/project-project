import { useAtomValue } from "@effect/atom-react"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { me } from "@/features/auth/atoms/auth"
import { EverhourApiKeyRow } from "@/features/everhour/components/EverhourApiKeyRow"
import { AccountDetail } from "@/features/profile/components/AccountDetail"
import { accountStatus } from "@/features/profile/lib/connectionStatus"
import { m } from "@/paraglide/messages"

export function EverhourAccountPage() {
  const viewer = useAtomValue(me())

  return (
    <AsyncView
      result={viewer}
      contained
      onInitial={() => <SettingsSkeleton rows={1} />}
      onSuccess={({ value: user }) => {
        const everhour = user.personalEverhour
        const account = everhour.email ?? everhour.name
        return (
          <AccountDetail
            kind="everhour"
            name={m.profile_everhour_title()}
            description={m.profile_connections_everhour_card()}
            about={m.profile_connections_everhour_about()}
            status={accountStatus(everhour)}
            meta={
              account
                ? [
                    {
                      label: m.profile_connections_meta_account(),
                      value: account
                    }
                  ]
                : []
            }
          >
            <EverhourApiKeyRow
              connected={everhour.connected}
              lastCheckError={everhour.lastCheckError}
            />
          </AccountDetail>
        )
      }}
    />
  )
}
