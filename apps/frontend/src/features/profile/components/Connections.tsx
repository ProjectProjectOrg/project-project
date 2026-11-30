import { useAtomValue } from "@effect/atom-react"
import { getRouteApi } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsGroup } from "@/components/shell/settings/SettingsGroup"
import { SettingsSection } from "@/components/shell/settings/SettingsSection"
import { SettingsSkeleton } from "@/components/shell/settings/SettingsSkeleton"
import { me } from "@/features/auth/atoms/auth"
import { EverhourRows } from "@/features/everhour/components/EverhourRows"
import { FigmaProfileSettings } from "@/features/figma/components/FigmaProfileSettings"
import { GithubRow } from "@/features/github/components/GithubRow"
import {
  figmaOAuthErrorMessage,
  githubOAuthErrorMessage,
  t3codeOAuthErrorMessage
} from "@/features/profile/lib/oauthErrors"
import { SlackProfileSettings } from "@/features/slack/components/ProfileSettings"
import { T3CodeProfileSettings } from "@/features/t3code/components/T3CodeProfileSettings"
import { announceConnected } from "@/features/t3code/lib/approvalTab"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/settings/profile/connections")

export function Connections() {
  const search = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const viewer = useAtomValue(me())
  const [githubOAuthError] = useState(() =>
    githubOAuthErrorMessage(search.error)
  )
  const [figmaOAuthError] = useState(() =>
    figmaOAuthErrorMessage(search.figmaError)
  )
  const [slackOAuthError] = useState(() =>
    search.slackError ? m.slack_oauth_error() : null
  )
  const [t3codeOAuthError] = useState(() =>
    t3codeOAuthErrorMessage(search.t3codeError)
  )

  useEffect(() => {
    if (search.t3codeConnected) announceConnected()
    if (
      !search.error &&
      !search.figmaError &&
      !search.slackError &&
      !search.t3codeError &&
      !search.t3codeConnected
    ) {
      return
    }
    void navigate({ to: ".", search: () => ({}), replace: true })
  }, [
    navigate,
    search.error,
    search.figmaError,
    search.slackError,
    search.t3codeError,
    search.t3codeConnected
  ])

  return (
    <AsyncView
      result={viewer}
      contained
      onInitial={() => <SettingsSkeleton rows={4} />}
      onSuccess={({ value: user }) => (
        <SettingsSection>
          <SettingsGroup>
            <GithubRow
              connected={user.personalGithub.connected}
              oauthError={githubOAuthError}
            />
            <EverhourRows everhour={user.personalEverhour} />
            <FigmaProfileSettings oauthError={figmaOAuthError} />
            <SlackProfileSettings oauthError={slackOAuthError} />
            <T3CodeProfileSettings oauthError={t3codeOAuthError} />
          </SettingsGroup>
        </SettingsSection>
      )}
    />
  )
}
