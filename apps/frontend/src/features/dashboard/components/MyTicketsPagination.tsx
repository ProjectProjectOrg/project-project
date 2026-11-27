import { useAtomSet, useAtomValue } from "@effect/atom-react"
import * as Result from "effect/reactivity/AsyncResult"

import { AsyncView } from "@/components/shell/AsyncView"
import {
  loadMoreMyTickets,
  type MyTicketsRequest
} from "@/features/tickets/atoms/myTickets"
import { TicketPagination } from "@/features/tickets/components/ticket-list/SectionList"

type MyTicketsPaginationProps = Readonly<{
  req: MyTicketsRequest
  nextCursor: string | null
  loaded: number
  total: number
}>

export function MyTicketsPagination({
  req,
  nextCursor,
  loaded,
  total
}: MyTicketsPaginationProps) {
  const loadMore = useAtomSet(loadMoreMyTickets(req))
  const state = useAtomValue(loadMoreMyTickets(req))
  return (
    <>
      <AsyncView
        result={state}
        contained
        reset={() => loadMore()}
        onInitial={() => null}
        onSuccess={() => null}
      />
      <TicketPagination
        requestKey={req.params.orgSlug}
        nextCursor={nextCursor}
        remaining={Math.max(0, total - loaded)}
        collapsed={false}
        loadingMore={state.waiting}
        failed={Result.isFailure(state)}
        loadMore={() => loadMore()}
      />
    </>
  )
}
