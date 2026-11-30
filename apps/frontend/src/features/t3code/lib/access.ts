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
