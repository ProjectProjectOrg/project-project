import { useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"
import { createContext, use, useMemo, type ReactNode } from "react"

import { useProjectRoute } from "@/features/projects/hooks/useProject"
import { sprintMembership } from "@/features/sprints/atoms/sprintList"
import {
  BoardCardSettings,
  useOptionalBoardCardSettings
} from "@/features/sprints/components/BoardCardSettings"

function useSettings() {
  const { sprintListReq } = useProjectRoute()
  const card = useOptionalBoardCardSettings()
  if (card === null)
    throw new Error("RowSettingsInner must be inside BoardCardSettings")
  const membership = useAtomValue(sprintMembership(sprintListReq))
  return useMemo(
    () => ({
      shows: card.shows,
      estimation: card.estimation,
      statuses: card.statuses,
      finished: card.finished,
      failedUpdates: card.failedUpdates,
      locale: card.locale,
      membership: Result.isSuccess(membership) ? membership.value : null
    }),
    [card, membership]
  )
}

const RowSettingsContext = createContext<ReturnType<typeof useSettings> | null>(
  null
)

function RowSettingsInner({ children }: Readonly<{ children: ReactNode }>) {
  const settings = useSettings()
  return <RowSettingsContext value={settings}>{children}</RowSettingsContext>
}

export function RowSettings({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <BoardCardSettings>
      <RowSettingsInner>{children}</RowSettingsInner>
    </BoardCardSettings>
  )
}

export function useRowSettings() {
  const settings = use(RowSettingsContext)
  if (settings === null) throw new Error("Row must be inside RowSettings")
  return settings
}
