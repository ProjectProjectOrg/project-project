import { useAtomValue } from "@effect/atom-react"
import { getRouteApi } from "@tanstack/react-router"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { useCallback, useEffect } from "react"

import { AccountDetail } from "@/features/profile/components/AccountDetail"
import { useOAuthNotice } from "@/features/profile/hooks/useOAuthNotice"
import { t3codeStatus } from "@/features/profile/lib/connectionStatus"
import { t3codeOAuthErrorMessage } from "@/features/profile/lib/oauthErrors"
import {
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { T3CodeLaunchSettings } from "@/features/t3code/components/T3CodeLaunchSettings"
import { T3CodeProfileSettings } from "@/features/t3code/components/T3CodeProfileSettings"
import { T3CodeProjects } from "@/features/t3code/components/T3CodeProjects"
import { accessLabel } from "@/features/t3code/lib/access"
import { announceConnected } from "@/features/t3code/lib/approvalTab"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

const routeApi = getRouteApi("/_authed/settings/profile/connections/t3code")

export function T3CodeAccountPage() {
  const search = routeApi.useSearch()
  const navigate = routeApi.useNavigate()
  const clear = useCallback(
    () => void navigate({ to: ".", search: () => ({}), replace: true }),
    [navigate]
  )
  const oauthError = useOAuthNotice(
    search.t3codeError,
    t3codeOAuthErrorMessage,
    clear
  )
  // This tab came back from T3 Code's approval page: tell the tab that
  // started connecting, and clear the flag.
  useEffect(() => {
    if (search.t3codeConnected === undefined) return
    announceConnected()
    clear()
  }, [search.t3codeConnected, clear])

  const profile = useAtomValue(t3codeProfileAtom(t3codeProfileRequest()))
  const value = Result.isSuccess(profile) ? profile.value : null
  const capabilities = useAtomValue(
    t3codeCapabilitiesAtom(t3codeCapabilitiesRequest())
  )
  const meta =
    value === null || !value.connected
      ? []
      : [
          {
            label: m.profile_connections_meta_account(),
            value: value.environmentLabel ?? value.environmentId ?? ""
          },
          {
            label: m.profile_connections_meta_access(),
            value: accessLabel(
              value,
              Result.isSuccess(capabilities) ? capabilities.value : null
            )
          },
          ...(value.expiresAt === null
            ? []
            : [
                {
                  label: m.profile_connections_meta_valid_until(),
                  value: DateTime.toDate(value.expiresAt).toLocaleDateString(
                    getLocale(),
                    { dateStyle: "medium" }
                  )
                }
              ])
        ]

  return (
    <AccountDetail
      kind="t3code"
      name={m.t3code_profile_title()}
      description={m.profile_connections_t3code_card()}
      about={m.profile_connections_t3code_about()}
      status={value === null ? null : t3codeStatus(value)}
      meta={meta}
      sections={
        value?.connected === true ? (
          <>
            <T3CodeLaunchSettings />
            <T3CodeProjects />
          </>
        ) : null
      }
    >
      <T3CodeProfileSettings oauthError={oauthError} />
    </AccountDetail>
  )
}
