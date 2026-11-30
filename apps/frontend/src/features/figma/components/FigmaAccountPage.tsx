import { useAtomValue } from "@effect/atom-react"
import { getRouteApi } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { useCallback } from "react"

import { figmaProfileAtom } from "@/features/figma/atoms/figma"
import { FigmaProfileSettings } from "@/features/figma/components/FigmaProfileSettings"
import { AccountDetail } from "@/features/profile/components/AccountDetail"
import { useOAuthNotice } from "@/features/profile/hooks/useOAuthNotice"
import { accountStatus } from "@/features/profile/lib/connectionStatus"
import { figmaOAuthErrorMessage } from "@/features/profile/lib/oauthErrors"
import { m } from "@/paraglide/messages"

const routeApi = getRouteApi("/_authed/settings/profile/connections/figma")

export function FigmaAccountPage() {
  const search = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const clear = useCallback(
    () => void navigate({ to: ".", search: () => ({}), replace: true }),
    [navigate]
  )
  const oauthError = useOAuthNotice(
    search.figmaError,
    figmaOAuthErrorMessage,
    clear
  )
  const profile = useAtomValue(figmaProfileAtom)
  const value = Result.isSuccess(profile) ? profile.value : null

  return (
    <AccountDetail
      kind="figma"
      name={m.figma_profile_title()}
      description={m.profile_connections_figma_card()}
      about={m.profile_connections_figma_about()}
      status={value === null ? null : accountStatus(value)}
      meta={
        value?.handle
          ? [
              {
                label: m.profile_connections_meta_account(),
                value: value.handle
              }
            ]
          : []
      }
    >
      <FigmaProfileSettings oauthError={oauthError} />
    </AccountDetail>
  )
}
