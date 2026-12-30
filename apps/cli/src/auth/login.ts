import { catalogVersion, cliOAuthClient, Tools } from "@pp/shared"
import * as Console from "effect/Console"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { callToolAs } from "../client/callTool"
import { notSignedIn, usage } from "../CliFailure"
import { withLoading } from "../output/loading"
import { muted, stderrTerminal } from "../output/terminal"
import { originOf } from "../servers/origin"
import { type SavedServer, ServerStore } from "../servers/ServerStore"
import { Browser } from "./Browser"
import { type Discovered, discover } from "./discovery"
import { type Listening, Loopback } from "./Loopback"
import { newPkce, type Pkce } from "./pkce"
import {
  DevicePoll,
  exchangeCode,
  pollDeviceToken,
  requestDeviceCode,
  type Tokens
} from "./tokens"

const decodeMe = Schema.decodeUnknownEffect(Tools.tools.me.successSchema)

const SCOPES = "openid profile email offline_access"

export const authorizeUrl = (
  discovered: Discovered,
  redirectUri: string,
  pkce: Pkce
) => {
  const url = new URL(discovered.authorizationEndpoint)
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: cliOAuthClient.id,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state: pkce.state,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    resource: discovered.resource
  }).toString()
  return url.href
}

const codeFrom = (params: URLSearchParams, pkce: Pkce) => {
  if (params.get("state") !== pkce.state) {
    return Effect.fail(
      notSignedIn("The sign-in redirect didn't match this login. Try again.")
    )
  }
  const error = params.get("error")
  if (error !== null) {
    return Effect.fail(
      notSignedIn(
        error === "access_denied"
          ? "Sign-in was cancelled."
          : `Sign-in failed: ${params.get("error_description") ?? error}.`
      )
    )
  }
  const code = params.get("code")
  return code === null
    ? Effect.fail(notSignedIn("The sign-in redirect had no code. Try again."))
    : Effect.succeed(code)
}

const redirected = (listening: Listening, origin: string) =>
  listening.redirect.pipe(
    Effect.timeoutOrElse({
      duration: "10 minutes",
      orElse: () =>
        Effect.fail(
          notSignedIn(`Sign-in timed out. Run \`pp login ${origin}\` again.`)
        )
    })
  )

const saveSignIn = (discovered: Discovered, tokens: Tokens) =>
  Effect.gen(function* () {
    const signedIn: SavedServer = {
      origin: discovered.origin,
      user: { id: "", name: "", email: "" },
      endpoints: {
        token: discovered.tokenEndpoint,
        revocation: discovered.revocationEndpoint
      },
      tokens
    }
    const me = yield* callToolAs(signedIn, "me", {}, decodeMe)
    const server: SavedServer = {
      ...signedIn,
      user: { id: me.user.id, name: me.user.name, email: me.user.email }
    }
    yield* (yield* ServerStore).save(server)
    return server
  })

const completeSignIn = (
  discovered: Discovered,
  pkce: Pkce,
  redirectUri: string,
  params: URLSearchParams
) =>
  Effect.gen(function* () {
    const code = yield* codeFrom(params, pkce)
    const tokens = yield* exchangeCode({
      origin: discovered.origin,
      tokenEndpoint: discovered.tokenEndpoint,
      code,
      redirectUri,
      verifier: pkce.verifier,
      resource: discovered.resource
    })
    return yield* saveSignIn(discovered, tokens)
  })

const signIn = (discovered: Discovered, pkce: Pkce) =>
  Effect.scoped(
    Effect.gen(function* () {
      const listening = yield* (yield* Loopback).listen(discovered.signInPages)
      const url = authorizeUrl(discovered, listening.redirectUri, pkce)
      yield* Console.error(
        `Opening your browser to sign in to ${discovered.origin}.\nIf it doesn't open, visit:\n\n  ${url}\n`
      )
      const opened = yield* (yield* Browser).open(url)
      if (!opened) {
        yield* Console.error(
          `No browser opened. On a machine without one, run \`pp login ${discovered.origin} --device\` instead.\n`
        )
      }
      const params = yield* redirected(listening, discovered.origin).pipe(
        withLoading("Waiting for you to approve in the browser")
      )
      return yield* completeSignIn(
        discovered,
        pkce,
        listening.redirectUri,
        params
      ).pipe(
        withLoading("Signing in"),
        Effect.onExit((exit) =>
          listening.finish(
            Exit.isSuccess(exit)
              ? { signedIn: true }
              : {
                  signedIn: false,
                  reason: params.get("error") ?? "sign_in_failed"
                }
          )
        )
      )
    })
  )

const pollUntilIssued = (
  discovered: Discovered,
  deviceCode: string,
  interval: Duration.Duration
) =>
  Effect.gen(function* () {
    let wait = interval
    while (true) {
      yield* Effect.sleep(wait)
      const polled = yield* pollDeviceToken({
        origin: discovered.origin,
        tokenEndpoint: discovered.tokenEndpoint,
        deviceCode,
        resource: discovered.resource
      })
      if (DevicePoll.$is("Issued")(polled)) return polled.tokens
      if (DevicePoll.$is("SlowDown")(polled)) {
        wait = Duration.sum(wait, Duration.seconds(5))
      }
    }
  })

const readableCode = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? code

const signInWithDevice = (discovered: Discovered) =>
  Effect.gen(function* () {
    if (discovered.deviceAuthorizationEndpoint === undefined) {
      return yield* usage(
        `${discovered.origin} doesn't support signing in with a code. Update the server, or run \`pp login ${discovered.origin}\` on a machine with a browser.`
      )
    }
    const device = yield* requestDeviceCode({
      origin: discovered.origin,
      endpoint: discovered.deviceAuthorizationEndpoint,
      scope: SCOPES,
      resource: discovered.resource
    })
    const terminal = stderrTerminal()
    yield* Console.error(
      `${muted(`To sign in to ${discovered.origin}, open this page on any device:`, terminal)}\n\n  ${device.verification_uri}\n\n${muted("and enter this code:", terminal)}\n\n  ${readableCode(device.user_code)}\n`
    )
    const tokens = yield* pollUntilIssued(
      discovered,
      device.device_code,
      Duration.seconds(device.interval ?? 5)
    ).pipe(withLoading("Waiting for you to approve the code"))
    return yield* saveSignIn(discovered, tokens).pipe(withLoading("Signing in"))
  })

export const catalogNotice = (discovered: Discovered) =>
  discovered.catalogVersion === undefined ||
  discovered.catalogVersion === catalogVersion
    ? Option.none()
    : Option.some(
        `${discovered.origin} knows a different set of tools than this pp. Commands whose input changed will ask you to run \`pp upgrade\`.`
      )

export const login = Effect.fn("login")(function* (
  address: string,
  options: Readonly<{ device: boolean }>
) {
  const origin = yield* Option.match(originOf(address), {
    onNone: () => Effect.fail(usage(`"${address}" isn't a valid address.`)),
    onSome: Effect.succeed
  })
  const discovered = yield* discover(origin)
  yield* Option.match(catalogNotice(discovered), {
    onNone: () => Effect.void,
    onSome: Console.error
  })
  return options.device
    ? yield* signInWithDevice(discovered)
    : yield* signIn(discovered, yield* newPkce)
})
