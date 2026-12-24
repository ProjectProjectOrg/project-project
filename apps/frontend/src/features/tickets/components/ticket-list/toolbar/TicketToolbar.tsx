import type { TicketFilter } from "@pp/shared"
import { useState } from "react"

import { useTicketSearch } from "../search"
import { TicketToolbarContext, type TicketToolbarProps } from "./context"
import { Filters } from "./Filters"
import { SearchInput } from "./parts"
import { ViewOptions } from "./ViewOptions"

export function TicketToolbar({
  query,
  onQueryChange,
  members,
  counts,
  filters,
  estimation,
  showSort = false,
  scopeKey,
  viewControls,
  viewActions,
  onResetViewControls,
  boardScope,
  saveActions,
  discardViewChanges
}: TicketToolbarProps) {
  const [focused, setFocused] = useState(false)
  const search = useTicketSearch(
    query.q,
    (q) => onQueryChange({ ...query, q }),
    scopeKey
  )
  const searchActive = focused || search.draft.length > 0

  const patchFilter = (patch: Partial<TicketFilter>) => {
    onQueryChange({ ...query, ...patch })
  }

  return (
    <TicketToolbarContext
      value={{
        viewControls,
        viewActions,
        onResetViewControls,
        query,
        onQueryChange,
        members,
        counts,
        filters,
        estimation,
        boardScope,
        saveActions,
        discardViewChanges,
        search,
        searchActive,
        setFocused,
        patchFilter
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput />
        <div className="relative flex flex-wrap items-center gap-2">
          <Filters />
          <ViewOptions showSort={showSort} />
        </div>
      </div>
    </TicketToolbarContext>
  )
}
