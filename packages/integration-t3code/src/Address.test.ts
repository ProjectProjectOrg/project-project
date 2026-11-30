import { it } from "@effect/vitest"
import { T3CodeAddressInvalid } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { describe, expect } from "vitest"

import { testHost } from "../test/host"
import { parseMcpUrl, requireReachableUrl } from "./Address"

const remote = { allowLocalAddresses: false }
const local = { allowLocalAddresses: true }

const parsed = (input: string, options = remote) =>
  parseMcpUrl(input, options).pipe(
    Effect.match({
      onFailure: (error) => error.reason,
      onSuccess: (url) => url.toString()
    })
  )

describe("parseMcpUrl", () => {
  it.effect("keeps an https MCP URL and drops its query and fragment", () =>
    Effect.gen(function* () {
      expect(yield* parsed(" https://abc.relay.example/mcp?x=1#y ")).toBe(
        "https://abc.relay.example/mcp"
      )
    })
  )

  it.effect("adds /mcp to a bare address", () =>
    Effect.gen(function* () {
      expect(yield* parsed("https://abc.relay.example")).toBe(
        "https://abc.relay.example/mcp"
      )
    })
  )

  it.effect("refuses what isn't a URL, credentials and other schemes", () =>
    Effect.gen(function* () {
      expect(yield* parsed("not a url")).toBe("invalid_url")
      expect(yield* parsed("https://u:p@abc.relay.example/mcp")).toBe(
        "invalid_url"
      )
      expect(yield* parsed("ftp://abc.relay.example/mcp")).toBe("invalid_url")
    })
  )

  it.effect(
    "refuses plain http, except to loopback when local addresses are allowed",
    () =>
      Effect.gen(function* () {
        expect(yield* parsed("http://abc.relay.example/mcp")).toBe("not_https")
        expect(yield* parsed("http://127.0.0.1:3773/mcp")).toBe("not_https")
        expect(yield* parsed("http://127.0.0.1:3773/mcp", local)).toBe(
          "http://127.0.0.1:3773/mcp"
        )
        expect(yield* parsed("http://10.0.0.5:3773/mcp", local)).toBe(
          "not_https"
        )
      })
  )
})

const isAddressInvalid = Schema.is(T3CodeAddressInvalid)

describe("requireReachableUrl", () => {
  it.effect("accepts a public https address", () =>
    requireReachableUrl(new URL("https://abc.relay.example/mcp")).pipe(
      Effect.provide(testHost())
    )
  )

  it.effect("refuses an address that isn't public", () =>
    Effect.gen(function* () {
      const error = yield* requireReachableUrl(
        new URL("https://intranet.corp/mcp")
      ).pipe(Effect.flip, Effect.provide(testHost()))
      expect(isAddressInvalid(error) && error.reason).toBe("not_public")
    })
  )

  it.effect("allows loopback only when local addresses are allowed", () =>
    Effect.gen(function* () {
      const loopback = new URL("http://127.0.0.1:3773/mcp")
      const refused = yield* requireReachableUrl(loopback).pipe(
        Effect.flip,
        Effect.provide(testHost())
      )
      expect(refused.reason).toBe("not_https")
      yield* requireReachableUrl(loopback).pipe(
        Effect.provide(testHost({ allowLocalAddresses: true }))
      )
    })
  )
})
