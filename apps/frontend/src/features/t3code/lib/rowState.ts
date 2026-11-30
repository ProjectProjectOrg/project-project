import type { PersonalT3Code } from "@pp/shared"
import * as DateTime from "effect/DateTime"

export type T3CodeRowState =
  | Readonly<{ kind: "disconnected" }>
  | Readonly<{
      kind: "connected"
      environment: string
      expiresAt: Date | null
      readOnly: boolean
      unreachable: boolean
      mcpUrl: string | null
    }>
  | Readonly<{
      kind: "reconnect"
      reason: "expired" | "revoked"
      environment: string
      expiresAt: Date | null
      mcpUrl: string | null
    }>

const hostOf = (url: string | null) => {
  if (url === null) return null
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/** What the member's T3 Code row should say, from the profile the server sent. */
export const t3codeRowState = (profile: PersonalT3Code) => {
  if (!profile.connected) {
    return { kind: "disconnected" } satisfies T3CodeRowState
  }
  const environment =
    profile.environmentLabel ?? hostOf(profile.mcpUrl) ?? profile.mcpUrl ?? ""
  const expiresAt =
    profile.expiresAt === null ? null : DateTime.toDate(profile.expiresAt)
  if (profile.status === "reconnect_required") {
    return {
      kind: "reconnect",
      reason: profile.reconnectReason ?? "revoked",
      environment,
      expiresAt,
      mcpUrl: profile.mcpUrl
    } satisfies T3CodeRowState
  }
  return {
    kind: "connected",
    environment,
    expiresAt,
    readOnly: !profile.canStartThreads,
    unreachable: profile.lastCheckError === "unreachable",
    mcpUrl: profile.mcpUrl
  } satisfies T3CodeRowState
}
