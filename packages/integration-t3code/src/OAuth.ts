import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  registerClient,
  startAuthorization
} from "@modelcontextprotocol/sdk/client/auth.js"
import type { AuthorizationServerMetadata } from "@modelcontextprotocol/sdk/shared/auth.js"
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js"
import { T3CodeAddressInvalid, T3CodeError } from "@pp/shared"
import * as Effect from "effect/Effect"

/** Reading threads and projects, and starting and messaging threads. */
export const T3CODE_SCOPES = ["orchestration:read", "orchestration:operate"]

/** Starting a thread needs the operate scope. */
export const canStartThreads = (scopes: ReadonlyArray<string>) =>
  scopes.includes("orchestration:operate")

export const T3CODE_OAUTH_CALLBACK_PATH =
  "/api/integrations/t3code/oauth/callback"

export const t3codeRedirectUri = (publicBaseUrl: string) =>
  new URL(T3CODE_OAUTH_CALLBACK_PATH, publicBaseUrl).toString()

export type T3CodeServer = Readonly<{
  /** The MCP resource the token is for, as T3 Code names it. */
  resource: string
  authorizationServerUrl: string
  metadata: AuthorizationServerMetadata
}>

/**
 * Finds the OAuth server behind an MCP URL (RFC 9728, then RFC 8414). A server
 * without protected-resource metadata, or one that can't register clients,
 * isn't a T3 Code we can sign in to.
 */
export const discover = (mcpUrl: URL, fetchFn: FetchLike) =>
  Effect.tryPromise({
    try: () => discoverOAuthServerInfo(mcpUrl, { fetchFn }),
    catch: () => new T3CodeAddressInvalid({ reason: "unreachable" })
  }).pipe(
    Effect.flatMap((info) => {
      const metadata = info.authorizationServerMetadata
      const resource = info.resourceMetadata?.resource
      if (
        metadata === undefined ||
        resource === undefined ||
        metadata.registration_endpoint === undefined ||
        !(metadata.code_challenge_methods_supported ?? []).includes("S256")
      ) {
        return Effect.fail(new T3CodeAddressInvalid({ reason: "not_t3code" }))
      }
      return Effect.succeed({
        resource,
        authorizationServerUrl: info.authorizationServerUrl,
        metadata
      } satisfies T3CodeServer)
    })
  )

/**
 * Registers ProjectProject as a public client. T3 Code's client ids are
 * signed and stateless, so one registration stays valid across restarts.
 */
export const register = (
  server: T3CodeServer,
  redirectUri: string,
  fetchFn: FetchLike
) =>
  Effect.tryPromise({
    try: () =>
      registerClient(server.authorizationServerUrl, {
        metadata: server.metadata,
        clientMetadata: {
          client_name: "ProjectProject",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: T3CODE_SCOPES.join(" ")
        },
        fetchFn
      }),
    catch: () => new T3CodeError({ reason: "t3code_registration_failed" })
  }).pipe(Effect.map((client) => client.client_id))

export const authorizationUrl = (
  server: T3CodeServer,
  input: Readonly<{ clientId: string; redirectUri: string; state: string }>
) =>
  Effect.tryPromise({
    try: () =>
      startAuthorization(server.authorizationServerUrl, {
        metadata: server.metadata,
        clientInformation: { client_id: input.clientId },
        redirectUrl: input.redirectUri,
        scope: T3CODE_SCOPES.join(" "),
        state: input.state,
        resource: new URL(server.resource)
      }),
    catch: () => new T3CodeError({ reason: "t3code_authorize_failed" })
  }).pipe(
    Effect.map(({ authorizationUrl, codeVerifier }) => ({
      authorizeUrl: authorizationUrl.toString(),
      codeVerifier
    }))
  )

export type T3CodeTokenGrant = Readonly<{
  accessToken: string
  expiresInSeconds: number
  scopes: ReadonlyArray<string>
}>

/**
 * Trades the code for an access token. T3 Code issues no refresh token, and
 * always sends `expires_in`; a grant without it is refused rather than
 * treated as never expiring.
 */
export const exchange = (
  server: T3CodeServer,
  input: Readonly<{
    clientId: string
    code: string
    codeVerifier: string
    redirectUri: string
  }>,
  fetchFn: FetchLike
) =>
  Effect.tryPromise({
    try: () =>
      exchangeAuthorization(server.authorizationServerUrl, {
        metadata: server.metadata,
        clientInformation: { client_id: input.clientId },
        authorizationCode: input.code,
        codeVerifier: input.codeVerifier,
        redirectUri: input.redirectUri,
        resource: new URL(server.resource),
        fetchFn
      }),
    catch: () => new T3CodeError({ reason: "t3code_token_exchange_failed" })
  }).pipe(
    Effect.flatMap((tokens) =>
      tokens.expires_in === undefined || tokens.expires_in <= 0
        ? Effect.fail(new T3CodeError({ reason: "t3code_token_invalid" }))
        : Effect.succeed({
            accessToken: tokens.access_token,
            expiresInSeconds: tokens.expires_in,
            scopes: (tokens.scope ?? "").split(" ").filter((s) => s !== "")
          } satisfies T3CodeTokenGrant)
    )
  )

/**
 * Revokes an access token (RFC 7009). Best effort: a token T3 Code no longer
 * knows, or a machine that is offline, leaves nothing to clean up here.
 */
export const revoke = (
  input: Readonly<{
    revocationEndpoint: string
    clientId: string
    token: string
  }>,
  fetchFn: FetchLike
) =>
  Effect.tryPromise(() =>
    fetchFn(input.revocationEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: input.token,
        token_type_hint: "access_token",
        client_id: input.clientId
      }).toString()
    })
  ).pipe(Effect.ignore)
