import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import type { PersonalT3Code } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { ConfirmButton } from "@pp/ui/confirm-button"
import { cn } from "@pp/ui/lib/utils"
import * as Exit from "effect/Exit"
import * as Match from "effect/Match"
import * as Result from "effect/reactivity/AsyncResult"
import { type FormEvent, useEffect, useState } from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { SettingsRow } from "@/components/shell/settings/SettingsSection"
import { SettingsInput } from "@/components/shell/settings/SettingsTextField"
import { IntegrationLogo } from "@/features/integrations/components/IntegrationLogo"
import {
  checkT3CodeAtom,
  connectT3CodeAtom,
  disconnectT3CodeAtom,
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"
import { accessLabel } from "@/features/t3code/lib/access"
import {
  openApprovalTab,
  showApproval,
  T3CODE_CONNECTED_CHANNEL
} from "@/features/t3code/lib/approvalTab"
import {
  type T3CodeRowState,
  t3codeRowState
} from "@/features/t3code/lib/rowState"
import { describeCause } from "@/lib/errorMessage"
import { mutationErrorText } from "@/lib/mutationError"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

const formatDate = (date: Date | null) =>
  date === null
    ? ""
    : date.toLocaleDateString(getLocale(), { dateStyle: "medium" })

const describeState = (state: T3CodeRowState, access: string) =>
  Match.value(state).pipe(
    Match.discriminatorsExhaustive("kind")({
      disconnected: () => m.t3code_profile_description(),
      connected: ({ environment, expiresAt }) =>
        m.t3code_profile_connected_status({
          environment,
          access,
          date: formatDate(expiresAt)
        }),
      reconnect: ({ reason, environment, expiresAt }) =>
        reason === "expired"
          ? m.t3code_profile_reconnect_expired({
              environment,
              date: formatDate(expiresAt)
            })
          : m.t3code_profile_reconnect_revoked({ environment })
    })
  )

export function T3CodeProfileSettings({
  oauthError
}: Readonly<{ oauthError: string | null }>) {
  const profile = useAtomValue(t3codeProfileAtom(t3codeProfileRequest()))

  return (
    <AsyncView
      result={profile}
      contained
      onInitial={() => (
        <SettingsRow
          icon={<IntegrationLogo kind="t3code" />}
          label={m.t3code_profile_title()}
          description={
            <span className="block h-3 w-40 animate-pulse rounded bg-muted" />
          }
        />
      )}
      onSuccess={({ value, waiting }) => (
        <T3CodeProfileContent
          profile={value}
          waiting={waiting}
          oauthError={oauthError}
        />
      )}
    />
  )
}

function T3CodeProfileContent({
  profile,
  waiting,
  oauthError
}: Readonly<{
  profile: PersonalT3Code
  waiting: boolean
  oauthError: string | null
}>) {
  const [mcpUrl, setMcpUrl] = useState("")
  const connect = useAtomSet(connectT3CodeAtom, { mode: "promiseExit" })
  const connectState = useAtomValue(connectT3CodeAtom)
  const req = t3codeProfileRequest()
  const check = useAtomSet(checkT3CodeAtom(req))
  const checkState = useAtomValue(checkT3CodeAtom(req))
  const disconnect = useAtomSet(disconnectT3CodeAtom(req), {
    mode: "promiseExit"
  })
  const disconnectState = useAtomValue(disconnectT3CodeAtom(req))
  const busy =
    waiting ||
    connectState.waiting ||
    checkState.waiting ||
    disconnectState.waiting
  const refreshProfile = useAtomRefresh(t3codeProfileAtom(req))
  const capabilitiesAtom = t3codeCapabilitiesAtom(t3codeCapabilitiesRequest())
  const refreshCapabilities = useAtomRefresh(capabilitiesAtom)
  const state = t3codeRowState(profile)
  const capabilities = useAtomValue(capabilitiesAtom)
  const access = accessLabel(
    profile,
    Result.isSuccess(capabilities) ? capabilities.value : null
  )

  // The member approves in their own T3 Code, in a new tab, so this page
  // stays put; T3 Code sends that tab back to the connections page.
  const startConnect = async (url: string) => {
    const tab = openApprovalTab()
    const exit = await connect({ mcpUrl: url })
    if (Exit.isSuccess(exit)) showApproval(tab, exit.value.authorizeUrl)
    else tab?.close()
  }

  useEffect(() => {
    const channel = new BroadcastChannel(T3CODE_CONNECTED_CHANNEL)
    channel.addEventListener("message", () => {
      refreshProfile()
      refreshCapabilities()
    })
    return () => channel.close()
  }, [refreshProfile, refreshCapabilities])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = mcpUrl.trim()
    if (trimmed) void startConnect(trimmed)
  }

  const statusNote =
    state.kind === "connected" && state.readOnly
      ? m.t3code_profile_read_only()
      : state.kind === "connected" && state.unreachable
        ? m.t3code_profile_unreachable({ environment: state.environment })
        : null
  const error =
    oauthError ??
    mutationErrorText(connectState) ??
    mutationErrorText(checkState) ??
    mutationErrorText(disconnectState) ??
    statusNote

  return (
    <>
      <SettingsRow
        icon={<IntegrationLogo kind="t3code" />}
        label={m.t3code_profile_title()}
        description={
          <span className={cn(busy && "animate-pulse")}>
            {describeState(state, access)}
          </span>
        }
        error={error}
      >
        {state.kind === "disconnected" ? null : (
          <div className="flex items-center gap-2">
            {state.kind === "reconnect" && state.mcpUrl !== null ? (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (state.mcpUrl !== null) void startConnect(state.mcpUrl)
                }}
              >
                {m.t3code_profile_reconnect_button()}
              </Button>
            ) : null}
            {state.kind === "connected" ? (
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                disabled={busy}
                onClick={() => check()}
              >
                {m.t3code_profile_check_button()}
              </Button>
            ) : null}
            {/* Approving again replaces the sign-in, so the member can pick
                another access level without disconnecting. */}
            {state.kind === "connected" && state.mcpUrl !== null ? (
              <Button
                type="button"
                variant="tertiary"
                size="sm"
                disabled={busy}
                title={m.t3code_profile_change_access_hint()}
                onClick={() => {
                  if (state.mcpUrl !== null) void startConnect(state.mcpUrl)
                }}
              >
                {m.t3code_profile_change_access_button()}
              </Button>
            ) : null}
            <ConfirmButton.Root>
              <ConfirmButton.Trigger
                type="button"
                variant="tertiary"
                size="sm"
                disabled={busy}
              >
                {m.t3code_profile_disconnect_button()}
              </ConfirmButton.Trigger>
              <ConfirmButton.Confirm>
                <ConfirmButton.Action
                  cancelLabel={m.common_cancel_button()}
                  describeError={describeCause}
                  prompt={m.t3code_profile_disconnect_confirm()}
                  label={m.t3code_profile_disconnect_button()}
                  onConfirm={() => disconnect()}
                />
              </ConfirmButton.Confirm>
            </ConfirmButton.Root>
          </div>
        )}
      </SettingsRow>
      {state.kind === "disconnected" ? (
        <SettingsRow
          label={m.t3code_profile_url_label()}
          description={m.t3code_profile_url_description()}
        >
          <form className="flex items-center gap-2" onSubmit={submit}>
            <SettingsInput
              type="url"
              value={mcpUrl}
              autoComplete="off"
              placeholder={m.t3code_profile_url_placeholder()}
              onChange={(event) => setMcpUrl(event.target.value)}
            />
            <Button type="submit" size="md" disabled={busy || !mcpUrl.trim()}>
              {m.t3code_profile_connect_button()}
            </Button>
          </form>
        </SettingsRow>
      ) : null}
    </>
  )
}
