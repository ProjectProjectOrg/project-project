import { it } from "@effect/vitest"
import {
  FigmaAuthInvalid,
  FigmaError,
  FigmaFileNotFound,
  FigmaRateLimited
} from "@pp/shared"
import { testHttpClient } from "@pp/shared/http/testing"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import { describe, expect, vi } from "vitest"

import * as Figma from "./Figma"

const isFigmaAuthInvalid = Schema.is(FigmaAuthInvalid)

const isFigmaFileNotFound = Schema.is(FigmaFileNotFound)

const isFigmaRateLimited = Schema.is(FigmaRateLimited)

const isFigmaError = Schema.is(FigmaError)

const credential = { _tag: "FigmaToken" as const, token: "secret-token" }

const jsonResponse = (
  status: number,
  body: Schema.Json,
  headers?: Record<string, string>
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  })

type FigmaApi = Parameters<typeof testHttpClient>[0]

const figmaLive = (figmaApi: FigmaApi) =>
  Figma.layer.pipe(Layer.provide(testHttpClient(figmaApi)))

describe("Figma status mapping", () => {
  it.effect("maps 401 to FigmaAuthInvalid", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const error = yield* Effect.flip(figma.getFile(credential, "abc123"))
      expect(isFigmaAuthInvalid(error)).toBe(true)
    }).pipe(
      Effect.provide(
        figmaLive(async () => jsonResponse(401, { message: "bad token" }))
      )
    )
  )

  it.effect("maps 404 to FigmaFileNotFound carrying the fileKey", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const error = yield* Effect.flip(figma.getFile(credential, "missing-key"))
      if (!isFigmaFileNotFound(error)) throw error
      expect(error.fileKey).toBe("missing-key")
    }).pipe(
      Effect.provide(
        figmaLive(async () => jsonResponse(404, { message: "not found" }))
      )
    )
  )

  it.effect("maps 429 to FigmaRateLimited reading the Retry-After header", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const error = yield* Effect.flip(figma.getFile(credential, "abc123"))
      if (!isFigmaRateLimited(error)) throw error
      expect(error.retryAfterSeconds).toBe(42)
    }).pipe(
      Effect.provide(
        figmaLive(async () =>
          jsonResponse(429, { message: "slow down" }, { "Retry-After": "42" })
        )
      )
    )
  )

  it.effect(
    "defaults FigmaRateLimited to 60 seconds when Retry-After is unparseable",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const error = yield* Effect.flip(figma.getFile(credential, "abc123"))
        if (!isFigmaRateLimited(error)) throw error
        expect(error.retryAfterSeconds).toBe(60)
      }).pipe(
        Effect.provide(
          figmaLive(async () =>
            jsonResponse(
              429,
              { message: "slow down" },
              { "Retry-After": "not-a-number" }
            )
          )
        )
      )
  )

  it.effect("gives up on a request Figma never answers", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const pending = yield* figma
        .getFile(credential, "abc123")
        .pipe(Effect.flip, Effect.forkChild)
      yield* TestClock.adjust("31 seconds")
      const error = yield* Fiber.join(pending)
      if (!isFigmaError(error)) throw error
      expect(error.reason).toBe("timeout")
    }).pipe(Effect.provide(figmaLive(() => new Promise<Response>(() => {}))))
  )

  it.effect("maps 500 to FigmaError", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const error = yield* Effect.flip(figma.getFile(credential, "abc123"))
      if (!isFigmaError(error)) throw error
      expect(error.reason).toBe("kaboom")
    }).pipe(
      Effect.provide(
        figmaLive(async () => jsonResponse(500, { message: "kaboom" }))
      )
    )
  )

  it.effect("maps a successful getFile response", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const file = yield* figma.getFile(credential, "abc123")
      expect(file.name).toBe("My Design File")
      expect(file.lastModified?.toISOString()).toBe("2026-01-02T03:04:05.000Z")
      expect(file.thumbnailUrl).toBe("https://figma-thumbnails.example/abc.png")
    }).pipe(
      Effect.provide(
        figmaLive(async () =>
          jsonResponse(200, {
            name: "My Design File",
            lastModified: "2026-01-02T03:04:05Z",
            thumbnailUrl: "https://figma-thumbnails.example/abc.png"
          })
        )
      )
    )
  )

  it.effect("rejects a malformed successful response", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const error = yield* Effect.flip(figma.getFile(credential, "abc123"))
      expect(isFigmaError(error)).toBe(true)
    }).pipe(
      Effect.provide(
        figmaLive(async () => jsonResponse(200, { lastModified: 42 }))
      )
    )
  )
})

describe("Figma subtle behaviours", () => {
  it.effect(
    "treats any per-item dev resource error as success returning null, regardless of wording",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const result = yield* figma.createDevResource(credential, {
          fileKey: "abc123",
          nodeId: "1:2",
          name: "Spec",
          url: "https://example.com/spec"
        })
        expect(result).toBeNull()
      }).pipe(
        Effect.provide(
          figmaLive(async () =>
            jsonResponse(200, {
              errors: [
                {
                  file_key: "abc123",
                  node_id: "1:2",
                  error: "some future figma wording"
                }
              ]
            })
          )
        )
      )
  )

  it.effect(
    "adopts the existing dev resource's id when Figma rejects a duplicate url",
    () => {
      const figmaApi = vi.fn<FigmaApi>(async ({ url }) => {
        if (url.includes("/v1/dev_resources") && !url.includes("/v1/files")) {
          return jsonResponse(200, {
            errors: [
              {
                file_key: "abc123",
                node_id: "1:2",
                error: "url already exists on node"
              }
            ]
          })
        }
        return jsonResponse(200, {
          dev_resources: [
            { id: "existing-dev-resource", url: "https://example.com/spec" }
          ]
        })
      })
      return Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const result = yield* figma.createDevResource(credential, {
          fileKey: "abc123",
          nodeId: "1:2",
          name: "Spec",
          url: "https://example.com/spec"
        })
        expect(result).toBe("existing-dev-resource")
        const lookup = figmaApi.mock.calls.find(([request]) =>
          request.url.includes("/dev_resources?node_ids=")
        )
        expect(lookup).toBeDefined()
      }).pipe(Effect.provide(figmaLive(figmaApi)))
    }
  )

  it.effect(
    "still returns null when the duplicate lookup finds no matching url",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const result = yield* figma.createDevResource(credential, {
          fileKey: "abc123",
          nodeId: "1:2",
          name: "Spec",
          url: "https://example.com/spec"
        })
        expect(result).toBeNull()
      }).pipe(
        Effect.provide(
          figmaLive(async ({ url }: Request) => {
            if (
              url.includes("/v1/dev_resources") &&
              !url.includes("/v1/files")
            ) {
              return jsonResponse(200, {
                errors: [
                  {
                    file_key: "abc123",
                    node_id: "1:2",
                    error: "url already exists on node"
                  }
                ]
              })
            }
            return jsonResponse(200, {
              dev_resources: [
                { id: "unrelated", url: "https://example.com/other" }
              ]
            })
          })
        )
      )
  )

  it.effect("returns the created dev resource id on success", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      const result = yield* figma.createDevResource(credential, {
        fileKey: "abc123",
        nodeId: "1:2",
        name: "Spec",
        url: "https://example.com/spec"
      })
      expect(result).toBe("dev-resource-1")
    }).pipe(
      Effect.provide(
        figmaLive(async () =>
          jsonResponse(200, {
            links_created: [{ id: "dev-resource-1" }],
            errors: []
          })
        )
      )
    )
  )

  it.effect(
    "still fails createDevResource on an HTTP-level error, unlike a per-item error",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const error = yield* Effect.flip(
          figma.createDevResource(credential, {
            fileKey: "abc123",
            nodeId: "1:2",
            name: "Spec",
            url: "https://example.com/spec"
          })
        )
        expect(isFigmaRateLimited(error)).toBe(true)
      }).pipe(
        Effect.provide(
          figmaLive(async () => jsonResponse(429, { message: "slow down" }))
        )
      )
  )

  it.effect("treats deleting an already-gone dev resource as success", () =>
    Effect.gen(function* () {
      const figma = yield* Figma.Figma
      yield* figma.deleteDevResource(credential, "abc123", "dev-resource-1")
    }).pipe(
      Effect.provide(
        figmaLive(async () => jsonResponse(404, { message: "not found" }))
      )
    )
  )

  it.effect(
    "getNodeName fails with FigmaFileNotFound when the node is absent",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const error = yield* Effect.flip(
          figma.getNodeName(credential, "abc123", "1:2")
        )
        if (!isFigmaFileNotFound(error)) throw error
        expect(error.fileKey).toBe("abc123")
      }).pipe(
        Effect.provide(figmaLive(async () => jsonResponse(200, { nodes: {} })))
      )
  )

  it.effect(
    "renderNode falls back to the file thumbnail when nodeId is null",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const bytes = yield* figma.renderNode(credential, "abc123", null, 1)
        expect(Array.from(bytes)).toEqual([1, 2, 3])
      }).pipe(
        Effect.provide(
          figmaLive(async ({ url }: Request) => {
            if (url.includes("/v1/files/")) {
              return jsonResponse(200, {
                name: "File",
                lastModified: null,
                thumbnailUrl: "https://figma-thumbnails.example/thumb.png"
              })
            }
            return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
          })
        )
      )
  )

  it.effect(
    "renderNode fails with node_not_renderable when the images map has a null entry",
    () =>
      Effect.gen(function* () {
        const figma = yield* Figma.Figma
        const error = yield* Effect.flip(
          figma.renderNode(credential, "abc123", "1:2", 1)
        )
        if (!isFigmaError(error)) throw error
        expect(error.reason).toBe("node_not_renderable")
      }).pipe(
        Effect.provide(
          figmaLive(async () => jsonResponse(200, { images: { "1:2": null } }))
        )
      )
  )
})
