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

export const offersModel = (
  capabilities: T3CodeCapabilities,
  selection: Pick<T3CodeModelSelection, "instanceId" | "model">
) =>
  capabilities.providers.some(
    (provider) =>
      provider.instanceId === selection.instanceId &&
      provider.models.some((model) => model.id === selection.model)
  )

export const T3CodeEnvironment = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  status: Schema.Literals(["connected", "linked", "unreachable"])
})
export type T3CodeEnvironment = Schema.Schema.Type<typeof T3CodeEnvironment>

export const T3CodeProject = Schema.Struct({
  environmentId: Schema.String,
  id: Schema.String,
  title: Schema.String,
  repository: Schema.NullOr(Schema.String),
  faviconPath: Schema.NullOr(Schema.String)
})
export type T3CodeProject = Schema.Schema.Type<typeof T3CodeProject>

export const T3CodeProjectRef = Schema.Struct({
  environmentId: Schema.String,
  id: Schema.String,
  title: Schema.String
})
export type T3CodeProjectRef = Schema.Schema.Type<typeof T3CodeProjectRef>

export const projectRef = (
  project: Pick<T3CodeProjectRef, "environmentId" | "id" | "title">
) =>
  ({
    environmentId: project.environmentId,
    id: project.id,
    title: project.title
  }) satisfies T3CodeProjectRef

export const T3CodeProjectChoice = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  chosen: Schema.NullOr(T3CodeProjectRef),
  suggested: Schema.NullOr(T3CodeProjectRef),
  matches: Schema.Array(T3CodeProjectRef)
})
export type T3CodeProjectChoice = Schema.Schema.Type<typeof T3CodeProjectChoice>

export const T3CodeOrgProjects = Schema.Struct({
  environments: Schema.Array(T3CodeEnvironment),
  t3Projects: Schema.Array(T3CodeProject),
  projects: Schema.Array(T3CodeProjectChoice)
})
export type T3CodeOrgProjects = Schema.Schema.Type<typeof T3CodeOrgProjects>

export const SetT3CodeProjectInput = Schema.Struct({
  project: Schema.NullOr(T3CodeProjectRef)
})
export type SetT3CodeProjectInput = Schema.Schema.Type<
  typeof SetT3CodeProjectInput
>
