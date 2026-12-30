import type { ToolError } from "@pp/shared"
import * as Runtime from "effect/Runtime"
import * as Schema from "effect/Schema"

export const ExitCode = {
  failure: 1,
  usage: 2,
  notSignedIn: 3,
  forbidden: 4,
  notFound: 5,
  invalidInput: 6,
  conflict: 7,
  unreachable: 8,
  externalService: 9,
  outdated: 10
} as const

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode]

export class CliFailure extends Schema.TaggedError<CliFailure>()("CliFailure", {
  message: Schema.String,
  code: Schema.Enum(ExitCode)
}) {
  get [Runtime.errorExitCode]() {
    return this.code
  }

  readonly [Runtime.errorReported] = false
}

const exitCodeByError: Readonly<
  Record<ToolError["_tag"] | "CatalogMismatch", ExitCode>
> = {
  Unauthorized: ExitCode.notSignedIn,
  Forbidden: ExitCode.forbidden,
  NotFound: ExitCode.notFound,
  Validation: ExitCode.invalidInput,
  MentionInvalid: ExitCode.invalidInput,
  AttachmentTooLarge: ExitCode.invalidInput,
  AttachmentTypeRejected: ExitCode.invalidInput,
  UnknownType: ExitCode.invalidInput,
  UnknownStatus: ExitCode.invalidInput,
  UnknownTags: ExitCode.invalidInput,
  NonMemberAssignees: ExitCode.invalidInput,
  AgentAssigneeRefused: ExitCode.forbidden,
  EstimationOff: ExitCode.invalidInput,
  EstimateUnitMismatch: ExitCode.invalidInput,
  HierarchyInvalid: ExitCode.invalidInput,
  RelationInvalid: ExitCode.invalidInput,
  InvalidBlocks: ExitCode.invalidInput,
  BodyEditFailed: ExitCode.invalidInput,
  TicketMoveRejected: ExitCode.invalidInput,
  DocConflict: ExitCode.invalidInput,
  SprintInvalid: ExitCode.invalidInput,
  CommentBodyInvalid: ExitCode.invalidInput,
  UploadFailed: ExitCode.invalidInput,
  TicketChanged: ExitCode.conflict,
  TicketArchiveConflict: ExitCode.conflict,
  BranchLinkConflict: ExitCode.conflict,
  GitHubConnectionConflict: ExitCode.conflict,
  CommentThreadResolved: ExitCode.conflict,
  SprintCompletedImmutable: ExitCode.conflict,
  StorageNotConnected: ExitCode.externalService,
  StorageConfigMissing: ExitCode.externalService,
  StorageError: ExitCode.externalService,
  BranchNotFound: ExitCode.externalService,
  GitHubTokenExpired: ExitCode.externalService,
  GitHubScopeInsufficient: ExitCode.externalService,
  GitHubError: ExitCode.externalService,
  RepoGone: ExitCode.externalService,
  RateLimited: ExitCode.externalService,
  CatalogMismatch: ExitCode.outdated
}

const isKnownError = (
  error: string
): error is ToolError["_tag"] | "CatalogMismatch" =>
  Object.hasOwn(exitCodeByError, error)

export const exitCodeForError = (error: string) =>
  isKnownError(error) ? exitCodeByError[error] : ExitCode.failure

export const notSignedIn = (message: string) =>
  new CliFailure({ message, code: ExitCode.notSignedIn })

export const usage = (message: string) =>
  new CliFailure({ message, code: ExitCode.usage })

export const unreachable = (message: string) =>
  new CliFailure({ message, code: ExitCode.unreachable })
