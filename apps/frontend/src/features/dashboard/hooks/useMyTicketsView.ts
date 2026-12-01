import { useAtomValue } from "@effect/atom-react"
import * as Schema from "effect/Schema"
import { createContext } from "react"

import { currentUserId } from "@/features/auth/atoms/auth"
import type { DashboardGrouping } from "@/features/dashboard/components/GroupedTicketList"
import { useDisplayProperties } from "@/features/tickets/hooks/useDisplayProperties"
import {
  createLocalStorageCodec,
  readLocalStorage,
  useLocalStorageState
} from "@/hooks/useLocalStorageState"

const groupingCodec = createLocalStorageCodec(
  Schema.Literals(["project", "status", "none"])
)
const flagCodec = createLocalStorageCodec(Schema.Boolean)

const DEFAULT_GROUPING: DashboardGrouping = "status"

export const ProjectChipShown = createContext(true)

const groupingKey = (key: string) => `projectproject:dashboard-grouping:${key}`
const finishedKey = (key: string) => `projectproject:my-tickets-finished:${key}`

export const readMyTicketsView = (viewerId: string, orgSlug: string) => ({
  grouping: readLocalStorage(
    groupingKey(`${viewerId}:${orgSlug}`),
    groupingCodec,
    DEFAULT_GROUPING
  ),
  finished: readLocalStorage(
    finishedKey(`${viewerId}:${orgSlug}`),
    flagCodec,
    false
  )
})

export function useMyTicketsView(orgSlug: string) {
  const key = `${useAtomValue(currentUserId) ?? ""}:${orgSlug}`
  const [grouping, setGrouping] = useLocalStorageState(
    groupingKey(key),
    groupingCodec,
    DEFAULT_GROUPING
  )
  const [finished, setFinished] = useLocalStorageState(
    finishedKey(key),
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
