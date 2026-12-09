import { useAtomValue } from "@effect/atom-react"
import type { GitState, StackLayerState, Ticket } from "@pp/shared"
import * as Option from "effect/Option"

import { ticketGitState } from "@/features/github/atoms/github"
import { projectRequest } from "@/features/projects/atoms/projects"

export type TicketGit = Readonly<{
  state: GitState | null
  stack: ReadonlyArray<StackLayerState>
  waiting: boolean
}>

export function useTicketGit(
  orgSlug: string,
  slug: string,
  ticket: Pick<Ticket, "id" | "gitState"> &
    Readonly<{ stack?: ReadonlyArray<StackLayerState> | undefined }>
) {
  const git = useAtomValue(
    ticketGitState({ req: projectRequest(orgSlug, slug), id: ticket.id })
  )
  return git.loaded
    ? {
        state: Option.getOrElse(git.state, () => ticket.gitState),
        stack: git.stack ?? [],
        waiting: git.waiting
      }
    : {
        state: ticket.gitState,
        stack: ticket.stack ?? [],
        waiting: git.waiting
      }
}
