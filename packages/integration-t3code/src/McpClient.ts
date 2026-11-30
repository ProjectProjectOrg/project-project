import { McpSchema } from "effect/ai"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import { RpcClient, RpcClientError, RpcSerialization } from "effect/rpc"
import * as Schema from "effect/Schema"

import { requireReachableUrl } from "./Address"

/**
 * T3 Code speaks the stateless MCP protocol, so each call is one JSON-RPC
 * request with no `initialize` handshake or session. The server routes on
 * the `mcp-method` and `mcp-name` headers and reads the client's identity
 * from `_meta`.
 */
export const MCP_PROTOCOL_VERSION = "2026-07-28"

const clientMeta = {
  "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
  "io.modelcontextprotocol/clientInfo": {
    name: "projectproject",
    version: "1"
  },
  "io.modelcontextprotocol/clientCapabilities": {}
}

/** T3 Code refused the token: it expired or was revoked. */
export class T3CodeUnauthorized extends Data.TaggedError(
  "T3CodeUnauthorized"
)<{}> {}

/** The machine or its relay didn't answer, or answered something else. */
export class T3CodeUnreachable extends Data.TaggedError("T3CodeUnreachable")<
  Readonly<{ detail: string }>
> {}

/** The tool ran and reported an error, such as an access level too low. */
export class T3CodeToolFailed extends Data.TaggedError("T3CodeToolFailed")<
  Readonly<{ message: string }>
> {}

export type T3CodeCallError =
  | T3CodeUnauthorized
  | T3CodeUnreachable
  | T3CodeToolFailed

/** A status-code failure carries the response it rejected. */
const statusOf = Schema.decodeUnknownOption(
  Schema.Struct({ response: Schema.Struct({ status: Schema.Finite }) })
)

// @effect-diagnostics-next-line unstableApiUsage:off
const classifyClientError = (error: RpcClientError.RpcClientError) => {
  const reason = error.reason
  if (
    Predicate.isTagged(reason, "HttpError") &&
    reason.kind === "StatusCodeError"
  ) {
    const status = Option.match(statusOf(reason.cause), {
      onNone: () => "unknown",
      onSome: ({ response }) => String(response.status)
    })
    if (status === "401" || status === "403") return new T3CodeUnauthorized()
    return new T3CodeUnreachable({ detail: `http_${status}` })
  }
  return new T3CodeUnreachable({ detail: reason._tag })
}

// @effect-diagnostics-next-line unstableApiUsage:off
const isRpcClientError = Schema.is(RpcClientError.RpcClientError)

const textOf = (result: McpSchema.CallToolResult) =>
  result.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")

/**
 * Calls one T3 Code MCP tool and returns its structured result. Needs an
 * `HttpClient`; the URL passes the host's address check on every call, so a
 * name that later resolves somewhere private is still refused, and a redirect
 * fails rather than being followed past that check.
 */
export const callTool = Effect.fn("T3CodeMcp.callTool")(function* (
  input: Readonly<{
    mcpUrl: string
    accessToken: string
    name: string
    arguments: Readonly<Record<string, Schema.Json>>
  }>
) {
  yield* requireReachableUrl(new URL(input.mcpUrl)).pipe(
    Effect.mapError((error) => new T3CodeUnreachable({ detail: error.reason }))
  )
  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.prependUrl(input.mcpUrl),
        HttpClientRequest.bearerToken(input.accessToken),
        HttpClientRequest.setHeaders({
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": MCP_PROTOCOL_VERSION,
          "mcp-method": "tools/call",
          "mcp-name": input.name
        })
      )
    ),
    HttpClient.filterStatusOk
  )
  const result = yield* Effect.gen(function* () {
    // @effect-diagnostics-next-line unstableApiUsage:off
    const protocol = yield* RpcClient.makeProtocolHttp(http)
    // @effect-diagnostics-next-line unstableApiUsage:off
    const client = yield* RpcClient.make(McpSchema.ClientRequestRpcs).pipe(
      // @effect-diagnostics-next-line unstableApiUsage:off
      Effect.provideService(RpcClient.Protocol, protocol)
    )
    return yield* client["tools/call"]({
      _meta: clientMeta,
      name: input.name,
      arguments: { ...input.arguments }
    })
  }).pipe(
    Effect.scoped,
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    // @effect-diagnostics-next-line unstableApiUsage:off
    Effect.provide(RpcSerialization.layerJsonRpc()),
    Effect.mapError((error) =>
      isRpcClientError(error)
        ? classifyClientError(error)
        : new T3CodeToolFailed({ message: error.message })
    )
  )
  if (result.isError === true) {
    return yield* new T3CodeToolFailed({ message: textOf(result) })
  }
  return result.structuredContent
})
