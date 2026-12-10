import { cliOAuthClient } from "@pp/shared"
import * as Clock from "effect/Clock"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import * as Schema from "effect/Schema"

import { CliFailure, ExitCode, notSignedIn, unreachable } from "../CliFailure"

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires_in: Schema.Finite
})

export type Tokens = Readonly<{
  accessToken: string
  refreshToken: string
  expiresAt: number
}>

const postToTokenEndpoint = (
  endpoint: string,
  params: Readonly<Record<string, string>>
) =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.bodyUrlParams({
        ...params,
        client_id: cliOAuthClient.id
      }),
      HttpClientRequest.acceptJson,
      client.execute,
      Effect.mapError(() =>
        unreachable(`Couldn't reach the sign-in server at ${endpoint}.`)
      )
    )
  )

const serverFailed = (origin: string, status: number) =>
  new CliFailure({
    message: `${origin} answered with HTTP ${status}.`,
    code: ExitCode.failure
  })

const tokensFrom = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.gen(function* () {
    const body = yield* HttpClientResponse.schemaBodyJson(TokenResponse)(
      response
    ).pipe(
      Effect.mapError(() =>
        notSignedIn("The server sent an unexpected sign-in response.")
      )
    )
    const now = yield* Clock.currentTimeMillis
    const tokens: Tokens = {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: now + body.expires_in * 1000
    }
    return tokens
  })

const requestTokens = (
  origin: string,
  tokenEndpoint: string,
  params: Readonly<Record<string, string>>
) =>
  Effect.gen(function* () {
    const response = yield* postToTokenEndpoint(tokenEndpoint, params)
    if (response.status >= 500) {
      return yield* serverFailed(origin, response.status)
    }
    if (response.status !== 200) {
      return yield* notSignedIn(
        `The server didn't accept the sign-in. Run \`pp login ${origin}\` again.`
      )
    }
    return yield* tokensFrom(response)
  })

const DeviceAuthorization = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  interval: Schema.optional(Schema.Finite)
})

export const requestDeviceCode = (
  input: Readonly<{
    origin: string
    endpoint: string
    scope: string
    resource: string
  }>
) =>
  Effect.gen(function* () {
    const response = yield* postToTokenEndpoint(input.endpoint, {
      scope: input.scope,
      resource: input.resource
    })
    if (response.status >= 500) {
      return yield* serverFailed(input.origin, response.status)
    }
    if (response.status !== 200) {
      return yield* notSignedIn(
        `${input.origin} didn't start a device sign-in.`
      )
    }
    return yield* HttpClientResponse.schemaBodyJson(DeviceAuthorization)(
      response
    ).pipe(
      Effect.mapError(() =>
        notSignedIn("The server sent an unexpected sign-in response.")
      )
    )
  })

const TokenError = Schema.Struct({ error: Schema.String })

export type DevicePoll = Data.TaggedEnum<{
  Issued: { readonly tokens: Tokens }
  Pending: {}
  SlowDown: {}
}>

export const DevicePoll = Data.taggedEnum<DevicePoll>()

export const pollDeviceToken = (
  input: Readonly<{
    origin: string
    tokenEndpoint: string
    deviceCode: string
    resource: string
  }>
) =>
  Effect.gen(function* () {
    const response = yield* postToTokenEndpoint(input.tokenEndpoint, {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: input.deviceCode,
      resource: input.resource
    })
    if (response.status >= 500) {
      return yield* serverFailed(input.origin, response.status)
    }
    if (response.status === 200) {
      return DevicePoll.Issued({ tokens: yield* tokensFrom(response) })
    }
    const { error } = yield* HttpClientResponse.schemaBodyJson(TokenError)(
      response
    ).pipe(
      Effect.mapError(() =>
        notSignedIn("The server sent an unexpected sign-in response.")
      )
    )
    switch (error) {
      case "authorization_pending":
        return DevicePoll.Pending()
      case "slow_down":
        return DevicePoll.SlowDown()
      case "access_denied":
        return yield* notSignedIn("Sign-in was declined.")
      case "expired_token":
        return yield* notSignedIn(
          `The code expired. Run \`pp login ${input.origin} --device\` again.`
        )
      default:
        return yield* notSignedIn(
          `The server didn't accept the sign-in. Run \`pp login ${input.origin} --device\` again.`
        )
    }
  })

export const exchangeCode = (
  input: Readonly<{
    origin: string
    tokenEndpoint: string
    code: string
    redirectUri: string
    verifier: string
    resource: string
  }>
) =>
  requestTokens(input.origin, input.tokenEndpoint, {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
    resource: input.resource
  })

export const refreshTokens = (
  input: Readonly<{
    origin: string
    tokenEndpoint: string
    refreshToken: string
    resource: string
  }>
) =>
  requestTokens(input.origin, input.tokenEndpoint, {
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    resource: input.resource
  })

export const revokeToken = (revocationEndpoint: string, token: string) =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClientRequest.post(revocationEndpoint).pipe(
      HttpClientRequest.bodyUrlParams({
        token,
        token_type_hint: "refresh_token",
        client_id: cliOAuthClient.id
      }),
      client.execute,
      Effect.asVoid,
      Effect.ignore
    )
  )
