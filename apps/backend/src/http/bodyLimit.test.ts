import { it } from "@effect/vitest"
import * as Effect from "effect/Effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import * as Layer from "effect/Layer"
import { expect } from "vitest"

import { BodyLimitLive, MAX_BODY_BYTES } from "./bodyLimit"

const post = (path: string, headers: Readonly<Record<string, string>>) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        Layer.mergeAll(
          BodyLimitLive,
          HttpRouter.add("POST", "/*", HttpServerResponse.empty())
        ),
        { disableLogger: true }
      )
    ),
    ({ handler }) =>
      Effect.promise(() =>
        handler(
          new Request(`http://localhost${path}`, { method: "POST", headers })
        )
      ),
    ({ dispose }) => Effect.promise(dispose)
  ).pipe(Effect.map((response) => response.status))

const oversized = { "content-length": String(MAX_BODY_BYTES + 1) }

it.effect("rejects a body over the limit before the route reads it", () =>
  Effect.gen(function* () {
    expect(yield* post("/api/auth/sign-in/email", oversized)).toBe(413)
    expect(yield* post("/mcp", oversized)).toBe(413)
  })
)

it.effect("lets streamed uploads and imports through at any size", () =>
  Effect.gen(function* () {
    expect(yield* post("/api/attachment-uploads?token=t", oversized)).toBe(204)
    expect(yield* post("/api/orgs/acme/project-imports", oversized)).toBe(204)
  })
)

it.effect("asks for a length when a capped body is chunked", () =>
  Effect.gen(function* () {
    expect(yield* post("/mcp", { "transfer-encoding": "chunked" })).toBe(411)
  })
)
