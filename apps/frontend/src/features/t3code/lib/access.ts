import type {
  PersonalT3Code,
  T3CodeCapabilities,
  T3CodeRuntimeMode
} from "@pp/shared"

import { m } from "@/paraglide/messages"

export const RUNTIME_LABELS = {
  "approval-required": m.t3code_launch_runtime_approval_required,
  "auto-accept-edits": m.t3code_launch_runtime_auto_accept_edits,
  auto: m.t3code_launch_runtime_auto,
  "full-access": m.t3code_launch_runtime_full_access
} satisfies Record<T3CodeRuntimeMode, () => string>

/**
 * What the member approved ProjectProject for in T3 Code: read only, or the
 * broadest permission mode its threads may run in. Until T3 Code has said
 * which mode, only that it can start threads.
 */
export const accessLabel = (
  profile: PersonalT3Code,
  capabilities: T3CodeCapabilities | null
) => {
  if (!profile.canStartThreads) return m.profile_connections_access_read()
  const approved = capabilities?.approvedRuntimeMode ?? null
  return approved === null
    ? m.profile_connections_access_start()
    : RUNTIME_LABELS[approved]()
}
