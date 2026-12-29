import type { GitState, GitStatesResponse, StackLayerState } from "@pp/shared"
import * as Match from "effect/Match"

export const shouldInvalidateTicketsForGitStates = (
  states: Pick<GitStatesResponse, "transitioned"> &
    Partial<Pick<GitStatesResponse, "changedTicketIds">>
) =>
  states.transitioned.length > 0 || (states.changedTicketIds?.length ?? 0) > 0

const gitStateIdentity = Match.type<GitState>().pipe(
  Match.discriminator("tag")(
    "branch_no_pr",
    "branch_pending",
    "stale_branch",
    (state) => `${state.tag}:${state.name}`
  ),
  Match.discriminator("tag")(
    "pr_open",
    (state) => `${state.tag}:${state.branch}:${state.number}:${state.draft}`
  ),
  Match.discriminator("tag")(
    "pr_closed",
    "pr_merged",
    "pr_pending",
    (state) => `${state.tag}:${state.branch}:${state.number}`
  ),
  Match.discriminator("tag")("no_branch", (state) => state.tag),
  Match.exhaustive
)

const stackIdentity = (stack: ReadonlyArray<StackLayerState> = []) =>
  JSON.stringify(
    stack.map((layer) => [
      layer.branch,
      layer.base,
      layer.depth,
      layer.deleted,
      layer.pr === null
        ? null
        : [layer.pr.number, layer.pr.state, layer.pr.draft, layer.pr.landed]
    ])
  )

export const changedGitStateTicketIds = (
  previous: GitStatesResponse | undefined,
  next: GitStatesResponse
) => {
  if (!previous) return []
  const ticketIds = new Set([
    ...Object.keys(previous.states),
    ...Object.keys(next.states),
    ...Object.keys(previous.stacks ?? {}),
    ...Object.keys(next.stacks ?? {})
  ])
  return [...ticketIds].filter((ticketId) => {
    if (
      stackIdentity(previous.stacks?.[ticketId]) !==
      stackIdentity(next.stacks?.[ticketId])
    )
      return true
    const before = previous.states[ticketId]
    const after = next.states[ticketId]
    if (!before) return after !== undefined && after.tag !== "no_branch"
    if (!after) return before.tag !== "no_branch"
    return gitStateIdentity(before) !== gitStateIdentity(after)
  })
}
