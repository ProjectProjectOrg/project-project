import type { EstimationMode, Member, TicketListQuery } from "@pp/shared"

import { useTicketSearch } from "../search"
import { TicketToolbarContext } from "./context"
import { Filters } from "./Filters"
import { filtersFor } from "./model"

// The backlog's filter menu for a list shown somewhere else (a doc's ticket
// list), on a query its owner keeps. No search field: its shortcut is the
// page's, and a doc can hold several lists. Compact, as the backlog's is
// while its search is open: the icon and how many filters are on.
export function TicketFilterBar({
  query,
  onQueryChange,
  members,
  estimation
}: Readonly<{
  query: TicketListQuery
  onQueryChange: (query: TicketListQuery) => void
  members: ReadonlyArray<Member>
  estimation: EstimationMode
}>) {
  const search = useTicketSearch(query.q, (q) => onQueryChange({ ...query, q }))
  return (
    <TicketToolbarContext
      value={{
        query,
        onQueryChange,
        members,
        counts: null,
        filters: filtersFor(null, false, estimation !== "off"),
        estimation,
        search,
        searchActive: true,
        controlsCompact: true,
        setFocused: () => undefined,
        patchFilter: (patch) => onQueryChange({ ...query, ...patch })
      }}
    >
      <Filters />
    </TicketToolbarContext>
  )
}
