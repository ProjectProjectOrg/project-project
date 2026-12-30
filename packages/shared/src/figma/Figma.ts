import * as Schema from "effect/Schema"

export const PersonalFigma = Schema.Struct({
  connected: Schema.Boolean,
  figmaUserId: Schema.NullOr(Schema.String),
  handle: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  lastVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastCheckError: Schema.NullOr(Schema.String)
})
export type PersonalFigma = typeof PersonalFigma.Type

export const FigmaProjectIntegrationStatus = Schema.Struct({
  connected: Schema.Boolean,
  handle: Schema.NullOr(Schema.String),
  connectedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastCheckStatus: Schema.NullOr(Schema.Literals(["ok", "error"])),
  lastCheckError: Schema.NullOr(Schema.String),
  storageConnected: Schema.Boolean
})
export type FigmaProjectIntegrationStatus =
  typeof FigmaProjectIntegrationStatus.Type

export const ConnectFigmaProjectInput = Schema.Struct({
  accessToken: Schema.String.pipe(Schema.check(Schema.isMinLength(1)))
})
export type ConnectFigmaProjectInput = typeof ConnectFigmaProjectInput.Type

export const FigmaLinkMetadata = Schema.Struct({
  fileKey: Schema.String,
  nodeId: Schema.NullOr(Schema.String),
  name: Schema.String,
  fileName: Schema.String,
  thumbnailUrl: Schema.NullOr(Schema.String),
  lastModified: Schema.NullOr(Schema.DateTimeUtc)
})
export type FigmaLinkMetadata = typeof FigmaLinkMetadata.Type
