import * as Result from "effect/reactivity/AsyncResult"

import type { IntegrationTone } from "@/features/integrations/components/IntegrationDetail"
import { m } from "@/paraglide/messages"

export type ConnectionStatus = Readonly<{
  tone: IntegrationTone
  label: string
}>

const connected = () =>
  ({
    tone: "connected",
    label: m.profile_connections_status_connected()
  }) satisfies ConnectionStatus

const notConnected = () =>
  ({
    tone: "idle",
    label: m.profile_connections_status_not_connected()
  }) satisfies ConnectionStatus

/** A connection whose last check failed still counts, but needs a look. */
export const accountStatus = (
  account: Readonly<{ connected: boolean; lastCheckError?: string | null }>
) => {
  if (!account.connected) return notConnected()
  if (account.lastCheckError) {
    return {
      tone: "attention",
      label: m.profile_connections_status_check_failed()
    } satisfies ConnectionStatus
  }
  return connected()
}

/** Slack is one link per organization that has a workspace. */
export const slackStatus = (
  profiles: ReadonlyArray<Readonly<{ slackUserId: string | null }>>
) => {
  if (profiles.length === 0) {
    return {
      tone: "idle",
      label: m.profile_connections_status_no_workspace()
    } satisfies ConnectionStatus
  }
  return profiles.some((profile) => profile.slackUserId !== null)
    ? connected()
    : notConnected()
}

export const t3codeStatus = (
  profile: Readonly<{
    connected: boolean
    status: "active" | "reconnect_required" | null
  }>
) => {
  if (!profile.connected) return notConnected()
  if (profile.status === "reconnect_required") {
    return {
      tone: "attention",
      label: m.profile_connections_status_reconnect()
    } satisfies ConnectionStatus
  }
  return connected()
}

export const statusOf = <A, E>(
  result: Result.AsyncResult<A, E>,
  toStatus: (value: A) => ConnectionStatus
) =>
  Result.isSuccess(result)
    ? toStatus(result.value)
    : ({
        tone: "attention",
        label: m.profile_connections_status_unavailable()
      } satisfies ConnectionStatus)
