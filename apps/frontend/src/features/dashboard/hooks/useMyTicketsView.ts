import { useAtomValue } from "@effect/atom-react"
import * as Schema from "effect/Schema"
import { createContext } from "react"

import { currentUserId } from "@/features/auth/atoms/auth"
import type { DashboardGrouping } from "@/features/dashboard/components/GroupedTicketList"
import { useDisplayProperties } from "@/features/tickets/hooks/useDisplayProperties"
import {
  createLocalStorageCodec,
  useLocalStorageState
} from "@/hooks/useLocalStorageState"

const groupingCodec = createLocalStorageCodec(
  Schema.Literals(["project", "status", "none"])
)
const flagCodec = createLocalStorageCodec(Schema.Boolean)

const DEFAULT_GROUPING: DashboardGrouping = "status"

// Whether rows and cards name their project; off when the list is already
// grouped by project.
export const ProjectChipShown = createContext(true)

// What My tickets shows, kept per person and organization.
export function useMyTicketsView(orgSlug: string) {
  const key = `${useAtomValue(currentUserId) ?? ""}:${orgSlug}`
  const [grouping, setGrouping] = useLocalStorageState(
    `projectproject:dashboard-grouping:${key}`,
    groupingCodec,
    DEFAULT_GROUPING
  )
  const [finished, setFinished] = useLocalStorageState(
    `projectproject:my-tickets-finished:${key}`,
    flagCodec,
    false
  )
  const [project, setProject] = useLocalStorageState(
    `projectproject:my-tickets-project:${key}`,
    flagCodec,
    true
  )
  const properties = useDisplayProperties()
  const changed = [
    grouping !== DEFAULT_GROUPING,
    finished,
    !project || !properties.isDefault
  ].filter(Boolean).length
  return {
    preferencesKey: key,
    grouping,
    setGrouping,
    finished,
    setFinished,
    project,
    setProject,
    properties,
    changed,
    reset: () => {
      setGrouping(DEFAULT_GROUPING)
      setFinished(false)
      setProject(true)
      properties.reset()
    }
  }
}

export type MyTicketsViewState = ReturnType<typeof useMyTicketsView>
