import * as Schema from "effect/Schema"

import { T3CodeReconnectReason } from "../errors"

/**
 * A member's own T3 Code connection. `status` is null when nothing is
 * connected. `canStartThreads` is false for a read-only approval.
 */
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

/** Where to send the member to approve ProjectProject in their T3 Code. */
export const T3CodeAuthorization = Schema.Struct({
  authorizeUrl: Schema.String
})
export type T3CodeAuthorization = Schema.Schema.Type<typeof T3CodeAuthorization>
