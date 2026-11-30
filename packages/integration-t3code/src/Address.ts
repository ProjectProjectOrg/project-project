import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js"
import { T3CodeAddressInvalid } from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { FetchHttpClient } from "effect/http"
import * as Layer from "effect/Layer"

import { T3CodeHost } from "./Host"

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

export const isLoopbackUrl = (url: URL) => LOOPBACK_HOSTS.has(url.hostname)

const invalid = (reason: T3CodeAddressInvalid["reason"]) =>
  Effect.fail(new T3CodeAddressInvalid({ reason }))

const readUrl = (input: string) =>
  Effect.try({
    try: () => new URL(input.trim()),
    catch: () => new T3CodeAddressInvalid({ reason: "invalid_url" })
  })

export const parseMcpUrl = (
  input: string,
  options: Readonly<{ allowLocalAddresses: boolean }>
) =>
  Effect.flatMap(readUrl(input), (url) => {
    if (url.username !== "" || url.password !== "")
      return invalid("invalid_url")
    const localHttp =
      url.protocol === "http:" &&
      options.allowLocalAddresses &&
      isLoopbackUrl(url)
    if (url.protocol === "http:" && !localHttp) return invalid("not_https")
    if (url.protocol !== "https:" && !localHttp) return invalid("invalid_url")
    url.hash = ""
    url.search = ""
    if (url.pathname === "" || url.pathname === "/") url.pathname = "/mcp"
    return Effect.succeed(url)
  })

export const requireReachableUrl = (url: URL) =>
  Effect.flatMap(Effect.service(T3CodeHost), (host) => {
    if (host.allowLocalAddresses && isLoopbackUrl(url)) return Effect.void
    if (url.protocol !== "https:") return invalid("not_https")
    return Effect.flatMap(host.isPublicUrl(url), (isPublic) =>
      isPublic ? Effect.void : invalid("not_public")
    )
  })

export class GuardedFetch extends Context.Service<GuardedFetch, FetchLike>()(
  "@pp/integration-t3code/Address/GuardedFetch"
) {}

export const guardedFetchLayer = Layer.effect(
  GuardedFetch,
  Effect.gen(function* () {
    const context = yield* Effect.context<T3CodeHost>()
    const fetch = yield* FetchHttpClient.Fetch
    return async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input)
      await Effect.runPromiseWith(context)(requireReachableUrl(url))
      return fetch(url, { ...init, redirect: "manual" })
    }
  })
)
