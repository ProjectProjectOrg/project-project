import { it } from "@effect/vitest"
import * as Attachments from "@pp/server-core/attachments/Attachments"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import { testHttpClient } from "@pp/shared/http/testing"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Layer from "effect/Layer"
import sharp from "sharp"
import { describe, expect } from "vitest"

import { attachmentRoutes } from "./Routes"

const epoch = DateTime.toDate(DateTime.makeUnsafe(0))

const servedImage = (fetched: Array<string>, contentType = "image/png") =>
  Effect.gen(function* () {
    const png = yield* Effect.promise(() =>
      sharp({
        create: { width: 600, height: 10, channels: 3, background: "#fff" }
      })
        .png()
        .toBuffer()
    )
    const storage = testHttpClient(({ url }) => {
      fetched.push(url)
      return new Response(new Uint8Array(png), { headers: { etag: '"abc"' } })
    })
    return (path: string, headers: Record<string, string> = {}) =>
      attachmentRoutes.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(
            new Request(`http://localhost${path}`, { headers })
          )
        ),
        Effect.provide(
          Layer.mergeAll(
            storage,
            Layer.mock(BetterAuth.BetterAuth, {
              getSession: () =>
                Effect.succeed({
                  user: {
                    id: "user-1",
                    email: "ada@example.test",
                    name: "Ada",
                    createdAt: epoch
                  },
                  session: { id: "session-1", expiresAt: epoch }
                })
            }),
            Layer.mock(Attachments.Attachments, {
              resolveForServing: () =>
                Effect.succeed({
                  url: "https://storage.example.test/object",
                  contentType
                })
            })
          )
        )
      )
  })

const etagOf = (response: HttpServerResponse.HttpServerResponse) =>
  response.headers["etag"]

describe("attachmentRoutes", () => {
  it.effect.each(["", "?w=256"])(
    "serves a type with smuggled parameters as a plain image that cannot run script (%s)",
    (query) =>
      Effect.gen(function* () {
        const serve = yield* servedImage([], "image/png;,text/html")
        const response = yield* serve(
          `/api/attachments/acme/01JBX7Q2K9ZWCVE8MTQ4RXPGHQ${query}`
        )
        expect(response.status).toBe(200)
        expect(
          HttpServerResponse.toWeb(response).headers.get("content-type")
        ).toBe("image/png")
        expect(response.headers["x-content-type-options"]).toBe("nosniff")
        expect(response.headers["content-security-policy"]).toContain("sandbox")
      })
  )

  it.effect(
    "answers a matching If-None-Match with 304 instead of resizing",
    () =>
      Effect.gen(function* () {
        const serve = yield* servedImage([])
        const response = yield* serve(
          "/api/attachments/acme/01JBX7Q2K9ZWCVE8MTQ4RXPGHN?w=256",
          { "if-none-match": '"abc-w256"' }
        )
        expect(response.status).toBe(304)
        expect(etagOf(response)).toBe('"abc-w256"')
      })
  )

  it.effect("serves a repeated resized image from memory", () =>
    Effect.gen(function* () {
      const fetched: Array<string> = []
      const serve = yield* servedImage(fetched)
      const path = "/api/attachments/acme/01JBX7Q2K9ZWCVE8MTQ4RXPGHP?w=256"
      const first = yield* serve(path)
      const second = yield* serve(path)
      const revalidated = yield* serve(path, { "if-none-match": '"abc-w256"' })
      expect([first.status, second.status, revalidated.status]).toEqual([
        200, 200, 304
      ])
      expect(etagOf(second)).toBe('"abc-w256"')
      expect(fetched).toHaveLength(1)
    })
  )
})
