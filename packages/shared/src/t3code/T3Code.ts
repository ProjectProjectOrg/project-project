import * as Schema from "effect/Schema"

import { T3CodeReconnectReason } from "../errors"

export const PersonalT3Code = Schema.Struct({
  connected: Schema.Boolean,
  status: Schema.NullOr(Schema.Literals(["active", "reconnect_required"])),
  reconnectReason: Schema.NullOr(T3CodeReconnectReason),
  mcpUrl: Schema.NullOr(Schema.String),
  environmentId: Schema.NullOr(Schema.String),
  environmentLabel: Schema.NullOr(Schema.String),
  canStartThreads: Schema.Boolean,
  connectedAt: Schema.NullOr(Schema.DateTimeUtc),
  expiresAt: Schema.NullOr(Schema.DateTimeUtc),
  lastVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastCheckError: Schema.NullOr(Schema.String)
})
export type PersonalT3Code = Schema.Schema.Type<typeof PersonalT3Code>

export const ConnectT3CodeInput = Schema.Struct({
  mcpUrl: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2048))
  )
})
export type ConnectT3CodeInput = Schema.Schema.Type<typeof ConnectT3CodeInput>

export const T3CodeAuthorization = Schema.Struct({
  authorizeUrl: Schema.String
})
export type T3CodeAuthorization = Schema.Schema.Type<typeof T3CodeAuthorization>

export const T3CodeRuntimeMode = Schema.Literals([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access"
])
export type T3CodeRuntimeMode = Schema.Schema.Type<typeof T3CodeRuntimeMode>

const RUNTIME_MODE_ORDER: ReadonlyArray<T3CodeRuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access"
]

export const runtimeModeWithin = (
  mode: T3CodeRuntimeMode,
  approved: T3CodeRuntimeMode | null
) =>
  approved === null ||
  RUNTIME_MODE_ORDER.indexOf(mode) <= RUNTIME_MODE_ORDER.indexOf(approved)

export const T3CodeWorkspace = Schema.Literals(["worktree", "root"])
export type T3CodeWorkspace = Schema.Schema.Type<typeof T3CodeWorkspace>

export const T3CodeModelSelection = Schema.Struct({
  instanceId: Schema.String,
  model: Schema.String,
  options: Schema.Record(Schema.String, Schema.String)
})
export type T3CodeModelSelection = Schema.Schema.Type<
  typeof T3CodeModelSelection
>

export const T3CodeLaunchSettings = Schema.Struct({
  promptTemplate: Schema.NullOr(Schema.String),
  defaultPromptTemplate: Schema.String,
  modelSelection: Schema.NullOr(T3CodeModelSelection),
  runtimeMode: Schema.NullOr(T3CodeRuntimeMode),
  workspace: T3CodeWorkspace
})
export type T3CodeLaunchSettings = Schema.Schema.Type<
  typeof T3CodeLaunchSettings
>

export const UpdateT3CodeLaunchSettingsInput = Schema.Struct({
  promptTemplate: Schema.NullOr(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(20_000)))
  ),
  modelSelection: Schema.NullOr(T3CodeModelSelection),
  runtimeMode: Schema.NullOr(T3CodeRuntimeMode),
  workspace: T3CodeWorkspace
})
export type UpdateT3CodeLaunchSettingsInput = Schema.Schema.Type<
  typeof UpdateT3CodeLaunchSettingsInput
>

export const T3CodeModelOption = Schema.Struct({
  id: Schema.String,
  values: Schema.Array(Schema.String),
  default: Schema.NullOr(Schema.String)
})

export const T3CodeModel = Schema.Struct({
  id: Schema.String,
  label: Schema.NullOr(Schema.String),
  favorite: Schema.Boolean,
  options: Schema.Array(T3CodeModelOption)
})

export const T3CodeCapabilities = Schema.Struct({
  approvedRuntimeMode: Schema.NullOr(T3CodeRuntimeMode),
  providers: Schema.Array(
    Schema.Struct({
      instanceId: Schema.String,
      driverKind: Schema.NullOr(Schema.String),
      name: Schema.String,
      runtimeModes: Schema.NullOr(Schema.Array(T3CodeRuntimeMode)),
      models: Schema.Array(T3CodeModel)
    })
  )
})
export type T3CodeCapabilities = Schema.Schema.Type<typeof T3CodeCapabilities>

export const T3CodeProject = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  repository: Schema.NullOr(Schema.String),
  faviconPath: Schema.NullOr(Schema.String)
})
export type T3CodeProject = Schema.Schema.Type<typeof T3CodeProject>

export const T3CodeProjectChoice = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  t3ProjectId: Schema.NullOr(Schema.String),
  t3ProjectTitle: Schema.NullOr(Schema.String),
  suggestedT3ProjectId: Schema.NullOr(Schema.String)
})
export type T3CodeProjectChoice = Schema.Schema.Type<typeof T3CodeProjectChoice>

export const T3CodeOrgProjects = Schema.Struct({
  t3Projects: Schema.Array(T3CodeProject),
  projects: Schema.Array(T3CodeProjectChoice)
})
export type T3CodeOrgProjects = Schema.Schema.Type<typeof T3CodeOrgProjects>

export const StartT3CodeTicketInput = Schema.Struct({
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
export type StartT3CodeTicketInput = Schema.Schema.Type<
  typeof StartT3CodeTicketInput
>

export const T3CodeTicketStart = Schema.Struct({
  threadId: Schema.String,
  link: Schema.NullOr(Schema.String),
  t3ProjectTitle: Schema.String,
  startedAt: Schema.DateTimeUtc
})
export type T3CodeTicketStart = Schema.Schema.Type<typeof T3CodeTicketStart>

export const SetT3CodeProjectInput = Schema.Struct({
  t3ProjectId: Schema.NullOr(Schema.String),
  t3ProjectTitle: Schema.NullOr(Schema.String)
})
export type SetT3CodeProjectInput = Schema.Schema.Type<
  typeof SetT3CodeProjectInput
>

const T3CODE_ASSIGNEE_PREFIX = "t3code:"

export const t3CodeAssigneeId = (userId: string) =>
  `${T3CODE_ASSIGNEE_PREFIX}${userId}`

export const t3CodeAssigneeOwner = (assigneeId: string) =>
  assigneeId.startsWith(T3CODE_ASSIGNEE_PREFIX)
    ? assigneeId.slice(T3CODE_ASSIGNEE_PREFIX.length)
    : null

export const assigneeCountsAs = (assigneeId: string, userId: string) =>
  assigneeId === userId || t3CodeAssigneeOwner(assigneeId) === userId

export const personAssignees = (assignees: ReadonlyArray<string>) =>
  assignees.filter((id) => t3CodeAssigneeOwner(id) === null)
