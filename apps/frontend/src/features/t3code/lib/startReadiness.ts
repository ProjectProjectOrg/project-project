import type {
  PersonalT3Code,
  T3CodeOrgProjects,
  T3CodeReconnectReason
} from "@pp/shared"
import * as Data from "effect/Data"

import { effectiveT3Project } from "./launchOptions"

export type StartReadiness = Data.TaggedEnum<{
  ready: Readonly<{ t3Project: Readonly<{ id: string; title: string }> | null }>
  notConnected: {}
  reconnect: Readonly<{ reason: T3CodeReconnectReason }>
  readOnly: {}
  noProject: {}
}>
export const StartReadiness = Data.taggedEnum<StartReadiness>()

export const startReadiness = (
  profile: PersonalT3Code,
  projects: T3CodeOrgProjects | null,
  projectSlug: string
) => {
  if (!profile.connected) return StartReadiness.notConnected()
  if (profile.status === "reconnect_required") {
    return StartReadiness.reconnect({
      reason: profile.reconnectReason ?? "revoked"
    })
  }
  if (!profile.canStartThreads) return StartReadiness.readOnly()
  const choice = projects?.projects.find(
    (project) => project.slug === projectSlug
  )
  if (projects === null || choice === undefined) {
    return StartReadiness.ready({ t3Project: null })
  }
  const effective = effectiveT3Project(choice)
  if (effective === null) return StartReadiness.noProject()
  const title =
    projects.t3Projects.find((project) => project.id === effective.id)?.title ??
    choice.t3ProjectTitle ??
    effective.id
  return StartReadiness.ready({ t3Project: { id: effective.id, title } })
}
