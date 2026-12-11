import type {
  EstimationMode,
  Member,
  TicketFilter,
  TicketListQuery
} from "@pp/shared"
import type { IconType } from "@pp/ui/icons"
import { createContext, use, type ReactNode } from "react"

import type { BoardScope } from "@/features/sprints/hooks/useBoardColumns"

import type { useTicketSearch } from "../search"
import type { FilterDimension } from "./model"

export type ToolbarSaveAction = Readonly<{
  label: string
  icon: IconType
  run: () => void
}>

export type TicketToolbarProps = Readonly<{
  query: TicketListQuery
  onQueryChange: (query: TicketListQuery) => void
  members: ReadonlyArray<Member>
  counts: Record<string, number> | null
  filters: ReadonlyArray<FilterDimension>
  estimation: EstimationMode
  scopeKey?: string
  viewControls?: ReactNode
  onResetViewControls?: () => void
  showSort?: boolean
  boardScope?: BoardScope
  saveActions?: ReadonlyArray<ToolbarSaveAction>
  discardViewChanges?: ToolbarSaveAction
}>

type TicketToolbarContextValue = Omit<TicketToolbarProps, "showSort"> &
  Readonly<{
    search: ReturnType<typeof useTicketSearch>
    searchActive: boolean
    controlsCompact: boolean
    setFocused: (focused: boolean) => void
    patchFilter: (patch: Partial<TicketFilter>) => void
  }>

export const TicketToolbarContext =
  createContext<TicketToolbarContextValue | null>(null)

export function useTicketToolbar() {
  const context = use(TicketToolbarContext)
  if (!context)
    throw new Error("Toolbar controls must render inside TicketToolbar")
  return context
}
