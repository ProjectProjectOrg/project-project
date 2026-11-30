import { useAtomValue } from "@effect/atom-react"
import { getRouteApi } from "@tanstack/react-router"
import { useCallback } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { me } from "@/features/auth/atoms/auth"
import { GithubRow } from "@/features/github/components/GithubRow"
import { AccountDetail } from "@/features/profile/components/AccountDetail"
import { useOAuthNotice } from "@/features/profile/hooks/useOAuthNotice"
import { accountStatus } from "@/features/profile/lib/connectionStatus"
import { githubOAuthErrorMessage } from "@/features/profile/lib/oauthErrors"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/settings/profile/connections/github")

export function GithubAccountPage() {
  const search = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const clear = useCallback(
    () => void navigate({ to: ".", search: () => ({}), replace: true }),
    [navigate]
  )
  const oauthError = useOAuthNotice(
    search.error,
    githubOAuthErrorMessage,
    clear
  )
  const viewer = useAtomValue(me())

  return (
    <AsyncView
      result={viewer}
      contained
      onInitial={() => <SettingsSkeleton rows={2} />}
      onSuccess={({ value: user }) => (
        <AccountDetail
          kind="github"
          name={m.profile_github_title()}
          description={m.profile_connections_github_card()}
          about={m.profile_connections_github_about()}
          status={accountStatus(user.personalGithub)}
        >
          <GithubRow
            connected={user.personalGithub.connected}
            oauthError={oauthError}
          />
        </AccountDetail>
      )}
    />
  )
}
