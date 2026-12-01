import * as Schema from "effect/Schema"

import { T3CodeModelSelection, T3CodeWorkspace } from "../t3code/T3Code"

export const AgentProvider = Schema.Literals(["t3code"])
export type AgentProvider = typeof AgentProvider.Type

export const StartAgentInput = Schema.Struct({
  provider: Schema.Literal("t3code"),
  t3Project: Schema.optional(
    Schema.Struct({ id: Schema.String, title: Schema.String })
  ),
  modelSelection: Schema.optional(Schema.NullOr(T3CodeModelSelection)),
  workspace: Schema.optional(T3CodeWorkspace),
  clientRequestId: Schema.String.pipe(
    Schema.check(Schema.isMinLength(8), Schema.isMaxLength(128))
  ),
  promptTemplate: Schema.optional(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(20_000)))
  )
})
export type StartAgentInput = typeof StartAgentInput.Type

export const AgentStart = Schema.Struct({
  provider: AgentProvider,
  threadId: Schema.String,
  link: Schema.NullOr(Schema.String),
  location: Schema.String,
  modelSelection: Schema.NullOr(T3CodeModelSelection),
  startedAt: Schema.DateTimeUtc
})
export type AgentStart = typeof AgentStart.Type

const AGENT_ASSIGNEE = /^agent:([^:]+):(.+)$/
const isAgentProvider = Schema.is(AgentProvider)

export const agentAssigneeId = (provider: AgentProvider, owner: string) =>
  `agent:${provider}:${owner}`

export const agentAssigneeIds = (owner: string) =>
  AgentProvider.literals.map((provider) => agentAssigneeId(provider, owner))

export const agentAssignee = (assigneeId: string) => {
  const [, provider, owner] = AGENT_ASSIGNEE.exec(assigneeId) ?? []
  return provider !== undefined &&
    owner !== undefined &&
    isAgentProvider(provider)
    ? { provider, owner }
    : null
}

export const assigneeOwner = (assigneeId: string) =>
  agentAssignee(assigneeId)?.owner ?? assigneeId

export const assigneeCountsAs = (assigneeId: string, userId: string) =>
  assigneeOwner(assigneeId) === userId

export const personAssignees = (assignees: ReadonlyArray<string>) =>
  assignees.filter((id) => agentAssignee(id) === null)
