import {
  AgentAssigneeRefused,
  type AgentProvider,
  agentAssignee,
  type ProjectScope
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"

export const AgentAssignees = Context.Reference<
  Readonly<{
    connected: (
      userId: string,
      provider: AgentProvider
    ) => Effect.Effect<boolean>
    assigned: (ticketId: string) => Effect.Effect<void, never, ProjectScope>
  }>
>("@pp/server-core/tickets/AgentAssignees", {
  defaultValue: () => ({
    connected: () => Effect.succeed(false),
    assigned: () => Effect.void
  })
})

const leaving = (from: ReadonlyArray<string>, to: ReadonlyArray<string>) =>
  from.flatMap((id) => {
    const agent = to.includes(id) ? null : agentAssignee(id)
    return agent === null ? [] : [{ id, ...agent }]
  })

export const checkAgentAssignees = Effect.fn("checkAgentAssignees")(function* (
  userId: string,
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>
) {
  const added = leaving(after, before)
  const notYours = [...added, ...leaving(before, after)].filter(
    ({ owner }) => owner !== userId
  )
  if (notYours.length > 0) {
    return yield* new AgentAssigneeRefused({
      assigneeIds: notYours.map(({ id }) => id),
      reason: "not_yours"
    })
  }
  if (added.length === 0) return false
  const agents = yield* AgentAssignees
  const connected = yield* Effect.forEach(added, ({ provider }) =>
    agents.connected(userId, provider)
  )
  const notConnected = added.filter((_, index) => !connected[index])
  if (notConnected.length > 0) {
    return yield* new AgentAssigneeRefused({
      assigneeIds: notConnected.map(({ id }) => id),
      reason: "not_connected"
    })
  }
  return true
})

export const startAssignedAgents = (ticketId: string) =>
  Effect.flatMap(AgentAssignees, (agents) => agents.assigned(ticketId))
