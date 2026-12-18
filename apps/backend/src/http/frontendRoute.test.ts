import * as BunHttpPlatform from "@effect/platform-bun/BunHttpPlatform"
import * as BunServices from "@effect/platform-bun/BunServices"
import { it } from "@effect/vitest"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import { HttpRouter } from "effect/http"
import * as Layer from "effect/Layer"
import { expect } from "vitest"

import { FrontendRouteLive } from "./frontendRoute"

const SHELL = "<!doctype html><title>shell</title>"

const frontend = (files: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped()
    yield* fs.makeDirectory(`${root}/assets`)
    for (const [name, content] of Object.entries(files)) {
      yield* fs.writeFileString(`${root}/${name}`, content)
    }
    const app = FrontendRouteLive.pipe(
      Layer.provide(BunHttpPlatform.layer),
      Layer.provide(BunServices.layer),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromUnknown({ FRONTEND_DIR: root }))
      )
    )
    const { handler, dispose } = HttpRouter.toWebHandler(app, {
      disableLogger: true
    })
    yield* Effect.addFinalizer(() => Effect.promise(dispose))
    return (path: string) =>
      Effect.promise(() => handler(new Request(`http://localhost${path}`)))
  }).pipe(Effect.provide(BunServices.layer))

const BUILT = { "index.html": SHELL, "assets/app-abc.js": "export {}" }

it.effect("serves hashed assets as immutable", () =>
  Effect.gen(function* () {
    const get = yield* frontend(BUILT)
    const response = yield* get("/assets/app-abc.js")
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable"
    )
  }).pipe(Effect.scoped)
)

it.effect("answers a missing asset with 404, not the shell", () =>
  Effect.gen(function* () {
    const get = yield* frontend(BUILT)
    expect((yield* get("/assets/gone-123.js")).status).toBe(404)
  }).pipe(Effect.scoped)
)

it.effect("serves the shell uncached for every app path", () =>
  Effect.gen(function* () {
    const get = yield* frontend(BUILT)
    for (const path of ["/", "/changelog/v2026.10.29", "/index.html/x"]) {
      const response = yield* get(path)
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("no-cache")
      expect(yield* Effect.promise(() => response.text())).toBe(SHELL)
    }
  }).pipe(Effect.scoped)
)

it.effect("leaves api and mcp paths to the server", () =>
  Effect.gen(function* () {
    const get = yield* frontend(BUILT)
    for (const path of ["/api", "/api/nope", "/API/nope", "/mcp/sse"]) {
      expect((yield* get(path)).status).toBe(404)
    }
  }).pipe(Effect.scoped)
)

it.effect("refuses to start without an index.html", () =>
  Effect.gen(function* () {
    const exit = yield* frontend({ "assets/app-abc.js": "" }).pipe(
      Effect.flatMap((get) => get("/")),
      Effect.exit
    )
    expect(Exit.isFailure(exit)).toBe(true)
  }).pipe(Effect.scoped)
)
