import { useAtomValue } from "@effect/atom-react"
import { getRouteApi } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { useCallback } from "react"

import { AccountDetail } from "@/features/profile/components/AccountDetail"
import { useOAuthNotice } from "@/features/profile/hooks/useOAuthNotice"
import { slackStatus } from "@/features/profile/lib/connectionStatus"
import { slackProfiles } from "@/features/slack/atoms/slack"
import { SlackProfileSettings } from "@/features/slack/components/ProfileSettings"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/settings/profile/connections/slack")

const slackOAuthError = (error: string | undefined) =>
  error === undefined ? null : m.slack_oauth_error()

export function SlackAccountPage() {
  const search = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const clear = useCallback(
    () => void navigate({ to: ".", search: () => ({}), replace: true }),
    [navigate]
  )
  const oauthError = useOAuthNotice(search.slackError, slackOAuthError, clear)
  const profiles = useAtomValue(slackProfiles({}))

  return (
    <AccountDetail
      kind="slack"
      name={m.slack_profile_title()}
      description={m.profile_connections_slack_card()}
      about={m.slack_profile_description()}
      status={Result.isSuccess(profiles) ? slackStatus(profiles.value) : null}
    >
      <SlackProfileSettings oauthError={oauthError} />
    </AccountDetail>
  )
}
