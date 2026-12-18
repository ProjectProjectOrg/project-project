import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { TicketPolicy } from "@pp/access/policies"
import {
  estimationUnit,
  type EstimationMode,
  type EstimateUnit,
  type ProjectDetail,
  type ProjectStatus
} from "@pp/shared"
import * as Result from "effect/reactivity/AsyncResult"
import type * as Atom from "effect/reactivity/Atom"
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useSyncExternalStore,
  type ReactNode
} from "react"

import {
  getCoalescingFailures,
  subscribeCoalescingFailures
} from "@/api/viewMutation"
import { richChipColors } from "@/features/auth/atoms/auth"
import { project } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { tagColorsFor, tagsRequest } from "@/features/tags/atoms/tags"
import {
  DISPLAY_PROPERTIES,
  useDisplayProperties,
  type DisplayProperty
} from "@/features/tickets/hooks/useDisplayProperties"
import { useEstimationMode } from "@/features/tickets/hooks/useEstimationMode"
import { useSubTicketsExpanded } from "@/features/tickets/hooks/useSubTicketsExpanded"
import { useTicketTypes } from "@/features/tickets/hooks/useTicketTypes"
import { useProjectActor } from "@/hooks/useActor"
import { getLocale, type Locale } from "@/paraglide/runtime"

export type BoardCardSettingsValue = Readonly<{
  shows: (property: DisplayProperty) => boolean
  estimation: EstimationMode
  unit: EstimateUnit | null
  expandedSubTickets: boolean
  editable: boolean
  canAssign: boolean
  tagColors: ReadonlyMap<string, string | null>
  rich: boolean
  project: ProjectDetail | null
  statuses: ReadonlyArray<ProjectStatus>
  types: ReturnType<typeof useTicketTypes>
  failedUpdates: ReadonlySet<Atom.Atom<unknown>>
  locale: Locale
}>

const NO_STATUSES: ReadonlyArray<ProjectStatus> = []

const BoardCardSettingsContext = createContext<BoardCardSettingsValue | null>(
  null
)

function useBoardSettings() {
  const { orgSlug, slug, projectReq } = useProjectRoute()
  const registry = use(RegistryContext)
  const { shows } = useDisplayProperties()
  const estimation = useEstimationMode()
  const [expandedSubTickets] = useSubTicketsExpanded()
  const actor = useProjectActor()
  const tagColors = useAtomValue(tagColorsFor(tagsRequest(orgSlug, slug)))
  const rich = useAtomValue(richChipColors)
  const projectResult = useAtomValue(project(projectReq))
  const types = useTicketTypes(orgSlug, slug)
  const statusesResult = useAtomValue(
    statusesFor(statusesRequest(orgSlug, slug))
  )
  const subscribeFailures = useCallback(
    (listener: () => void) => subscribeCoalescingFailures(registry, listener),
    [registry]
  )
  const getFailures = useCallback(
    () => getCoalescingFailures(registry),
    [registry]
  )
  const failedUpdates = useSyncExternalStore(
    subscribeFailures,
    getFailures,
    getFailures
  )
  const projectValue = Result.isSuccess(projectResult)
    ? projectResult.value
    : null
  const statuses = Result.isSuccess(statusesResult)
    ? statusesResult.value
    : NO_STATUSES
  const editable = TicketPolicy.canChange(actor, { content: true })
  const canAssign = TicketPolicy.canChange(actor, { assignees: true })
  const locale = getLocale()
  const shown = DISPLAY_PROPERTIES.filter(shows).join(" ")

  return useMemo(() => {
    const visible = new Set(shown.split(" "))
    return {
      shows: (property: DisplayProperty) => visible.has(property),
      estimation,
      unit: estimationUnit(estimation),
      expandedSubTickets,
      editable,
      canAssign,
      tagColors,
      rich,
      project: projectValue,
      statuses,
      types,
      failedUpdates,
      locale
    } satisfies BoardCardSettingsValue
  }, [
    shown,
    estimation,
    expandedSubTickets,
    editable,
    canAssign,
    tagColors,
    rich,
    projectValue,
    statuses,
    types,
    failedUpdates,
    locale
  ])
}

export function BoardCardSettings({
  children
}: Readonly<{ children: ReactNode }>) {
  const settings = useBoardSettings()
  return (
    <BoardCardSettingsContext value={settings}>
      {children}
    </BoardCardSettingsContext>
  )
}

export function useOptionalBoardCardSettings() {
  return use(BoardCardSettingsContext)
}
