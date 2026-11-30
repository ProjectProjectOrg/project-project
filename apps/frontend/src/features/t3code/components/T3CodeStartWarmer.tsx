import { useAtomMount, useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"

import {
  t3codeCapabilitiesAtom,
  t3codeCapabilitiesRequest,
  t3codeLaunchSettingsAtom,
  t3codeLaunchSettingsRequest,
  t3codeOrgProjectsAtom,
  t3codeOrgProjectsRequest,
  t3codeProfileAtom,
  t3codeProfileRequest
} from "@/features/t3code/atoms/t3code"

export const useT3CodeConnected = () => {
  const profile = useAtomValue(t3codeProfileAtom(t3codeProfileRequest()))
  return Result.isSuccess(profile) && profile.value.connected
}

function KeepWarm({ orgSlug }: Readonly<{ orgSlug: string }>) {
  useAtomMount(t3codeLaunchSettingsAtom(t3codeLaunchSettingsRequest()))
  useAtomMount(t3codeCapabilitiesAtom(t3codeCapabilitiesRequest()))
  useAtomMount(t3codeOrgProjectsAtom(t3codeOrgProjectsRequest(orgSlug)))
  return null
}

export function T3CodeStartWarmer({ orgSlug }: Readonly<{ orgSlug: string }>) {
  return useT3CodeConnected() ? <KeepWarm orgSlug={orgSlug} /> : null
}
