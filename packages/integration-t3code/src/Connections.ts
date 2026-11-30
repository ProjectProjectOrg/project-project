// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash } from "node:crypto"

import { Db } from "@pp/db"
import { userT3codeIntegration, userT3codeOauthState } from "@pp/db/schema"
import {
  T3CodeAddressInvalid,
  T3CodeError,
  T3CodeNotConnected,
  T3CodeReconnectRequired,
  type PersonalT3Code
} from "@pp/shared"
import { and, eq, gt, isNull } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Crypto from "effect/Crypto"
import * as DateTime from "effect/DateTime"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Base64Url from "effect/encoding/Base64Url"
import { HttpClient } from "effect/http"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import {
  GuardedFetch,
  guardedFetchLayer,
  parseMcpUrl,
  requireReachableUrl
} from "./Address"
import { T3CodeHost } from "./Host"
import { callTool, type T3CodeCallError } from "./McpClient"
import * as OAuth from "./OAuth"

const STATE_TTL = Duration.minutes(10)
const NETWORK_TIMEOUT = Duration.seconds(15)
const REVOKE_TIMEOUT = Duration.seconds(5)

const hashState = (state: string) =>
  createHash("sha256").update(state).digest("hex")

const EnvironmentIdentity = Schema.Struct({
  environmentId: Schema.String,
  label: Schema.optional(Schema.NullOr(Schema.String))
})
const decodeEnvironmentIdentity =
  Schema.decodeUnknownEffect(EnvironmentIdentity)

/**
 * The authorization-server metadata a pending sign-in keeps: what the code
 * exchange needs, and the RFC 7009 revocation endpoint, which the SDK's
 * metadata type doesn't name.
 */
const StoredServerMetadata = Schema.Struct({
  issuer: Schema.String,
  authorization_endpoint: Schema.String,
  token_endpoint: Schema.String,
  response_types_supported: Schema.Array(Schema.String),
  token_endpoint_auth_methods_supported: Schema.optional(
    Schema.Array(Schema.String)
  ),
  revocation_endpoint: Schema.optional(Schema.String)
})
const decodeStoredServerMetadata =
  Schema.decodeUnknownEffect(StoredServerMetadata)

const isT3CodeError = Schema.is(T3CodeError)

// T3 Code reports a refused call as `{ code, message }` JSON; the message is
// written for people.
const ToolFailure = Schema.fromJsonString(
  Schema.Struct({ message: Schema.String })
)
const decodeToolFailure = Schema.decodeUnknownOption(ToolFailure)

export const failureDetail = (text: string) =>
  Option.match(decodeToolFailure(text), {
    onNone: () => text,
    onSome: (failure) => failure.message
  })

type IntegrationRow = typeof userT3codeIntegration.$inferSelect

export const notConnected: PersonalT3Code = {
  connected: false,
  status: null,
  reconnectReason: null,
  mcpUrl: null,
  environmentId: null,
  environmentLabel: null,
  canStartThreads: false,
  connectedAt: null,
  expiresAt: null,
  lastVerifiedAt: null,
  lastCheckError: null
}

const fromDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date)

/**
 * The profile a member sees. An expired sign-in needs reconnecting whatever
 * the stored status says; a stored `reconnect_required` means T3 Code refused
 * the token before it expired, so it was revoked.
 */
export const toProfile = (row: IntegrationRow, now: Date) => {
  const expired = row.expiresAt.getTime() <= now.getTime()
  const revoked = row.status === "reconnect_required"
  return {
    connected: true,
    status: expired || revoked ? "reconnect_required" : "active",
    reconnectReason: expired ? "expired" : revoked ? "revoked" : null,
    mcpUrl: row.mcpUrl,
    environmentId: row.environmentId,
    environmentLabel: row.environmentLabel,
    canStartThreads: OAuth.canStartThreads(row.scopes),
    connectedAt: fromDate(row.connectedAt),
    expiresAt: fromDate(row.expiresAt),
    lastVerifiedAt: fromDate(row.lastVerifiedAt),
    lastCheckError: row.lastCheckError
  } satisfies PersonalT3Code
}

/** Reads which T3 Code the token belongs to; also proves the token works. */
const readEnvironment = (mcpUrl: string, accessToken: string) =>
  callTool({
    mcpUrl,
    accessToken,
    name: "t3_environment_read",
    arguments: {}
  }).pipe(
    Effect.flatMap((content) =>
      decodeEnvironmentIdentity(content).pipe(
        Effect.mapError(
          () => new T3CodeError({ reason: "t3code_identity_unreadable" })
        )
      )
    ),
    Effect.timeoutOrElse({
      duration: NETWORK_TIMEOUT,
      orElse: () =>
        Effect.fail(new T3CodeError({ reason: "t3code_unreachable" }))
    })
  )

const checkErrorOf = (error: T3CodeCallError | T3CodeError) =>
  Match.valueTags(error, {
    T3CodeUnauthorized: () => "revoked",
    T3CodeUnreachable: () => "unreachable",
    T3CodeToolFailed: () => "tool_failed",
    T3CodeError: ({ reason }) =>
      reason === "t3code_unreachable" ? "unreachable" : reason
  })

export class T3CodeConnections extends Context.Service<
  T3CodeConnections,
  Readonly<{
    getProfile: (userId: string) => Effect.Effect<PersonalT3Code>
    beginConnect: (
      userId: string,
      mcpUrl: string
    ) => Effect.Effect<
      Readonly<{ authorizeUrl: string }>,
      T3CodeAddressInvalid | T3CodeError
    >
    completeConnect: (
      userId: string,
      input: Readonly<{ code: string; state: string; iss: string | null }>
    ) => Effect.Effect<PersonalT3Code, T3CodeAddressInvalid | T3CodeError>
    checkProfile: (
      userId: string
    ) => Effect.Effect<PersonalT3Code, T3CodeNotConnected>
    disconnectProfile: (userId: string) => Effect.Effect<PersonalT3Code>
    /**
     * Calls a tool on the member's T3 Code with their sign-in. A refused
     * token marks the connection as needing a reconnect.
     */
    callTool: (
      userId: string,
      name: string,
      args: Readonly<Record<string, Schema.Json>>,
      options?: Readonly<{ timeout?: Duration.Duration }>
    ) => Effect.Effect<
      Schema.Json | undefined,
      T3CodeNotConnected | T3CodeReconnectRequired | T3CodeError
    >
  }>
>()("@pp/integration-t3code/Connections/T3CodeConnections") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const crypto = yield* Crypto.Crypto
  const host = yield* T3CodeHost
  const http = yield* HttpClient.HttpClient
  const fetchFn = yield* GuardedFetch
  const redirectUri = OAuth.t3codeRedirectUri(host.publicBaseUrl)

  const withServices = <A, E>(
    effect: Effect.Effect<A, E, T3CodeHost | HttpClient.HttpClient>
  ) =>
    effect.pipe(
      Effect.provideService(T3CodeHost, host),
      Effect.provideService(HttpClient.HttpClient, http)
    )

  const findRow = (userId: string) =>
    db
      .select()
      .from(userT3codeIntegration)
      .where(eq(userT3codeIntegration.userId, userId))
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.map((rows) => Option.fromNullishOr(rows[0]))
      )

  const openToken = (row: IntegrationRow) =>
    host.open({
      ciphertext: row.encryptedAccessToken,
      nonce: row.accessTokenNonce,
      tag: row.accessTokenTag
    })

  const revokeRow = (row: IntegrationRow) =>
    row.revocationEndpoint === null
      ? Effect.void
      : openToken(row).pipe(
          Effect.flatMap((token) =>
            OAuth.revoke(
              {
                revocationEndpoint: row.revocationEndpoint ?? "",
                clientId: row.clientId,
                token
              },
              fetchFn
            )
          ),
          Effect.timeout(REVOKE_TIMEOUT),
          Effect.ignore
        )

  const getProfile = Effect.fn("T3CodeConnections.getProfile")(function* (
    userId: string
  ) {
    const row = yield* findRow(userId)
    const now = yield* DateTime.nowAsDate
    return Option.match(row, {
      onNone: () => notConnected,
      onSome: (found) => toProfile(found, now)
    })
  })

  const beginConnect = Effect.fn("T3CodeConnections.beginConnect")(function* (
    userId: string,
    input: string
  ) {
    const parsed = yield* parseMcpUrl(input, {
      allowLocalAddresses: host.allowLocalAddresses
    })
    yield* withServices(requireReachableUrl(parsed))
    const server = yield* OAuth.discover(parsed, fetchFn).pipe(
      Effect.timeoutOrElse({
        duration: NETWORK_TIMEOUT,
        orElse: () =>
          Effect.fail(new T3CodeAddressInvalid({ reason: "unreachable" }))
      })
    )
    const clientId = yield* OAuth.register(server, redirectUri, fetchFn).pipe(
      Effect.timeoutOrElse({
        duration: NETWORK_TIMEOUT,
        orElse: () =>
          Effect.fail(new T3CodeAddressInvalid({ reason: "unreachable" }))
      })
    )
    const state = Base64Url.encode(
      yield* crypto.randomBytes(32).pipe(Effect.orDie)
    )
    const { authorizeUrl, codeVerifier } = yield* OAuth.authorizationUrl(
      server,
      { clientId, redirectUri, state }
    )
    const now = yield* DateTime.now
    yield* db
      .insert(userT3codeOauthState)
      .values({
        userId,
        stateHash: hashState(state),
        codeVerifier,
        mcpUrl: parsed.toString(),
        resource: server.resource,
        authorizationServerUrl: server.authorizationServerUrl,
        authorizationServerMetadata: server.metadata,
        clientId,
        expiresAt: DateTime.toDate(DateTime.addDuration(now, STATE_TTL))
      })
      .pipe(Effect.orDie)
    return { authorizeUrl }
  })

  const consumeState = (userId: string, state: string) =>
    Effect.gen(function* () {
      const now = yield* DateTime.nowAsDate
      const rows = yield* db
        .update(userT3codeOauthState)
        .set({ consumedAt: now })
        .where(
          and(
            eq(userT3codeOauthState.stateHash, hashState(state)),
            eq(userT3codeOauthState.userId, userId),
            isNull(userT3codeOauthState.consumedAt),
            gt(userT3codeOauthState.expiresAt, now)
          )
        )
        .returning()
        .pipe(Effect.orDie)
      const row = rows[0]
      if (row === undefined) {
        return yield* new T3CodeError({ reason: "t3code_oauth_state_invalid" })
      }
      return row
    })

  const completeConnect = Effect.fn("T3CodeConnections.completeConnect")(
    function* (
      userId: string,
      input: Readonly<{ code: string; state: string; iss: string | null }>
    ) {
      const pending = yield* consumeState(userId, input.state)
      const metadata = yield* decodeStoredServerMetadata(
        pending.authorizationServerMetadata
      ).pipe(
        Effect.mapError(
          () => new T3CodeError({ reason: "t3code_oauth_state_invalid" })
        )
      )
      // RFC 9207: T3 Code names itself in the redirect; a different issuer
      // means the code came from somewhere else.
      if (input.iss !== null && input.iss !== metadata.issuer) {
        return yield* new T3CodeError({ reason: "t3code_issuer_mismatch" })
      }
      const server: OAuth.T3CodeServer = {
        resource: pending.resource,
        authorizationServerUrl: pending.authorizationServerUrl,
        metadata: {
          ...metadata,
          response_types_supported: [...metadata.response_types_supported],
          token_endpoint_auth_methods_supported:
            metadata.token_endpoint_auth_methods_supported === undefined
              ? undefined
              : [...metadata.token_endpoint_auth_methods_supported]
        }
      }
      const grant = yield* OAuth.exchange(
        server,
        {
          clientId: pending.clientId,
          code: input.code,
          codeVerifier: pending.codeVerifier,
          redirectUri
        },
        fetchFn
      ).pipe(
        Effect.timeoutOrElse({
          duration: NETWORK_TIMEOUT,
          orElse: () =>
            Effect.fail(new T3CodeError({ reason: "t3code_unreachable" }))
        })
      )
      const identity = yield* withServices(
        readEnvironment(pending.mcpUrl, grant.accessToken)
      ).pipe(
        Effect.mapError((error) =>
          isT3CodeError(error)
            ? error
            : new T3CodeError({
                reason: `t3code_verify_${checkErrorOf(error)}`
              })
        )
      )
      const previous = yield* findRow(userId)
      const sealed = yield* host.seal(grant.accessToken)
      const now = yield* DateTime.now
      const nowDate = DateTime.toDate(now)
      const values = {
        mcpUrl: pending.mcpUrl,
        issuer: metadata.issuer,
        revocationEndpoint: metadata.revocation_endpoint ?? null,
        clientId: pending.clientId,
        encryptedAccessToken: sealed.ciphertext,
        accessTokenNonce: sealed.nonce,
        accessTokenTag: sealed.tag,
        scopes: grant.scopes,
        expiresAt: DateTime.toDate(
          DateTime.add(now, { seconds: grant.expiresInSeconds })
        ),
        environmentId: identity.environmentId,
        environmentLabel: identity.label ?? null,
        status: "active" as const,
        updatedAt: nowDate,
        lastVerifiedAt: nowDate,
        lastCheckStatus: "ok" as const,
        lastCheckError: null
      }
      yield* db
        .insert(userT3codeIntegration)
        .values({ userId, connectedAt: nowDate, ...values })
        .onConflictDoUpdate({
          target: userT3codeIntegration.userId,
          set: values
        })
        .pipe(Effect.orDie)
      // A reconnect replaces the old sign-in, so it shouldn't linger in the
      // member's Sharing & access list.
      if (Option.isSome(previous)) yield* revokeRow(previous.value)
      return yield* getProfile(userId)
    }
  )

  const recordCheck = (
    checked: IntegrationRow,
    result:
      | Readonly<{ ok: true; label: string | null }>
      | Readonly<{ ok: false; error: string }>
  ) =>
    Effect.gen(function* () {
      const now = yield* DateTime.nowAsDate
      yield* db
        .update(userT3codeIntegration)
        .set(
          result.ok
            ? {
                environmentLabel: result.label,
                status: "active",
                updatedAt: now,
                lastVerifiedAt: now,
                lastCheckStatus: "ok",
                lastCheckError: null
              }
            : {
                // Only a refused token needs reconnecting; an offline
                // machine keeps its connection.
                status:
                  result.error === "revoked" ? "reconnect_required" : "active",
                updatedAt: now,
                lastCheckStatus: "error",
                lastCheckError: result.error
              }
        )
        .where(
          and(
            eq(userT3codeIntegration.userId, checked.userId),
            eq(
              userT3codeIntegration.encryptedAccessToken,
              checked.encryptedAccessToken
            )
          )
        )
        .pipe(Effect.orDie)
    })

  const checkProfile = Effect.fn("T3CodeConnections.checkProfile")(function* (
    userId: string
  ) {
    const found = yield* findRow(userId)
    if (Option.isNone(found)) return yield* new T3CodeNotConnected()
    const row = found.value
    const now = yield* DateTime.nowAsDate
    if (row.expiresAt.getTime() <= now.getTime()) return toProfile(row, now)
    const outcome = yield* openToken(row).pipe(
      Effect.flatMap((token) =>
        withServices(readEnvironment(row.mcpUrl, token))
      ),
      Effect.match({
        onSuccess: (identity) => ({
          ok: true as const,
          label: identity.label ?? null
        }),
        onFailure: (error) => ({
          ok: false as const,
          error: checkErrorOf(error)
        })
      })
    )
    yield* recordCheck(row, outcome)
    return yield* getProfile(userId)
  })

  const disconnectProfile = Effect.fn("T3CodeConnections.disconnectProfile")(
    function* (userId: string) {
      const found = yield* findRow(userId)
      if (Option.isSome(found)) {
        yield* db
          .delete(userT3codeIntegration)
          .where(eq(userT3codeIntegration.userId, userId))
          .pipe(Effect.orDie)
        yield* revokeRow(found.value)
      }
      return notConnected
    }
  )

  const callMemberTool = Effect.fn("T3CodeConnections.callTool")(function* (
    userId: string,
    name: string,
    args: Readonly<Record<string, Schema.Json>>,
    options: Readonly<{ timeout?: Duration.Duration }> = {}
  ) {
    const found = yield* findRow(userId)
    if (Option.isNone(found)) return yield* new T3CodeNotConnected()
    const row = found.value
    const now = yield* DateTime.nowAsDate
    const profile = toProfile(row, now)
    if (profile.reconnectReason !== null) {
      return yield* new T3CodeReconnectRequired({
        reason: profile.reconnectReason
      })
    }
    const token = yield* openToken(row).pipe(
      Effect.mapError(
        () => new T3CodeError({ reason: "t3code_secret_storage_unavailable" })
      )
    )
    return yield* withServices(
      callTool({
        mcpUrl: row.mcpUrl,
        accessToken: token,
        name,
        arguments: args
      })
    ).pipe(
      Effect.timeoutOrElse({
        duration: options.timeout ?? NETWORK_TIMEOUT,
        orElse: () =>
          Effect.fail(new T3CodeError({ reason: "t3code_unreachable" }))
      }),
      Effect.catchTags({
        T3CodeUnauthorized: () =>
          recordCheck(row, { ok: false, error: "revoked" }).pipe(
            Effect.andThen(
              Effect.fail(new T3CodeReconnectRequired({ reason: "revoked" }))
            )
          ),
        T3CodeUnreachable: () =>
          Effect.fail(new T3CodeError({ reason: "t3code_unreachable" })),
        T3CodeToolFailed: ({ message }) =>
          Effect.fail(
            new T3CodeError({
              reason: "t3code_tool_failed",
              detail: failureDetail(message)
            })
          )
      })
    )
  })

  return T3CodeConnections.of({
    callTool: callMemberTool,
    getProfile,
    beginConnect,
    completeConnect,
    checkProfile,
    disconnectProfile
  })
})

export const layer = Layer.effect(T3CodeConnections, make).pipe(
  Layer.provide(guardedFetchLayer)
)
