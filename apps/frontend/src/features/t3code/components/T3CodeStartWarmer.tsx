import { useAtomMount, useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"

import {
  t3codeCapabilitiesAtom,
  t3codeLaunchSettingsAtom,
  t3codeOrgProjectsAtom,
  t3codeProfileAtom
} from "@/features/t3code/atoms/t3code"

/** Whether the member connected their T3 Code. */
export const useT3CodeConnected = () => {
  const profile = useAtomValue(t3codeProfileAtom)
  return Result.isSuccess(profile) && profile.value.connected
}

function KeepWarm({ orgSlug }: Readonly<{ orgSlug: string }>) {
  useAtomMount(t3codeLaunchSettingsAtom)
  useAtomMount(t3codeCapabilitiesAtom)
  useAtomMount(t3codeOrgProjectsAtom(orgSlug))
  return null
}

/**
 * Keeps what the start composer shows (settings, models, T3 Code projects)
 * loaded while a project is open, for a member who connected T3 Code, so
 * the composer opens filled in from its shortcut, a menu or cmd+k.
 */
export function T3CodeStartWarmer({ orgSlug }: Readonly<{ orgSlug: string }>) {
  return useT3CodeConnected() ? <KeepWarm orgSlug={orgSlug} /> : null
}
