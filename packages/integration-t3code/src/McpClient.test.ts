import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { afterAll, beforeAll, describe, expect } from "vitest"

import { testHost } from "../test/host"
import { callTool } from "./McpClient"

type Seen = Readonly<{ headers: Headers; body: unknown }>

const decodeRequest = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.Finite,
    params: Schema.Struct({ name: Schema.String })
  })
)

const seen: Array<Seen> = []
let server: ReturnType<typeof Bun.serve> | undefined

/** A stateless MCP server: `/moved` redirects to `/mcp`, 401 without the token, otherwise answers by tool name. */
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const raw: unknown = await request.json()
      const body = decodeRequest(raw)
      seen.push({ headers: request.headers, body: raw })
      if (new URL(request.url).pathname.startsWith("/moved")) {
        return new Response("", {
          status: 307,
          headers: { location: "/mcp" }
        })
      }
      if (request.headers.get("authorization") !== "Bearer good") {
        return new Response("", { status: 401 })
      }
      const result =
        body.params.name === "t3_environment_read"
          ? {
              content: [],
              structuredContent: { environmentId: "env-1", label: "Mac" }
            }
          : {
              content: [{ type: "text", text: "access level too low" }],
              isError: true
            }
      return Response.json({ jsonrpc: "2.0", id: body.id, result })
    }
  })
})

afterAll(() => server?.stop(true))

const layer = Layer.mergeAll(
  testHost({ allowLocalAddresses: true }),
  FetchHttpClient.layer
)

const mcpUrl = () => `http://127.0.0.1:${server?.port}/mcp`

describe("callTool", () => {
  it.effect("returns the structured result and sends the routing headers", () =>
    Effect.gen(function* () {
      const result = yield* callTool({
        mcpUrl: mcpUrl(),
        accessToken: "good",
        name: "t3_environment_read",
        arguments: {}
      })
      expect(result).toEqual({ environmentId: "env-1", label: "Mac" })
      const request = seen.at(-1)
      expect(request?.headers.get("mcp-method")).toBe("tools/call")
      expect(request?.headers.get("mcp-name")).toBe("t3_environment_read")
      expect(request?.headers.get("mcp-protocol-version")).toBe("2026-07-28")
      expect(request?.body).toMatchObject({
        method: "tools/call",
        params: {
          name: "t3_environment_read",
          _meta: {
            "io.modelcontextprotocol/clientInfo": { name: "projectproject" }
          }
        }
      })
    }).pipe(Effect.provide(layer))
  )

  it.effect("reports a refused token as unauthorized", () =>
    Effect.gen(function* () {
      const error = yield* callTool({
        mcpUrl: mcpUrl(),
        accessToken: "revoked",
        name: "t3_environment_read",
        arguments: {}
      }).pipe(Effect.flip)
      expect(error._tag).toBe("T3CodeUnauthorized")
    }).pipe(Effect.provide(layer))
  )

  it.effect("reports a tool error with its text", () =>
    Effect.gen(function* () {
      const error = yield* callTool({
        mcpUrl: mcpUrl(),
        accessToken: "good",
        name: "t3_thread_launch",
        arguments: { title: "x" }
      }).pipe(Effect.flip)
      expect(error).toMatchObject({
        _tag: "T3CodeToolFailed",
        message: "access level too low"
      })
    }).pipe(Effect.provide(layer))
  )

  it.effect("fails on a redirect instead of following it", () =>
    Effect.gen(function* () {
      const before = seen.length
      const error = yield* callTool({
        mcpUrl: `http://127.0.0.1:${server?.port}/moved`,
        accessToken: "good",
        name: "t3_environment_read",
        arguments: {}
      }).pipe(Effect.flip)
      expect(error).toMatchObject({
        _tag: "T3CodeUnreachable",
        detail: "http_307"
      })
      expect(seen.length - before).toBe(1)
    }).pipe(Effect.provide(layer))
  )

  it.effect("refuses loopback when local addresses aren't allowed", () =>
    Effect.gen(function* () {
      const error = yield* callTool({
        mcpUrl: mcpUrl(),
        accessToken: "good",
        name: "t3_environment_read",
        arguments: {}
      }).pipe(Effect.flip)
      expect(error._tag).toBe("T3CodeUnreachable")
    }).pipe(Effect.provide(Layer.mergeAll(testHost(), FetchHttpClient.layer)))
  )
})
