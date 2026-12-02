import * as Docs from "@pp/server-core/docs/Docs"
import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const DocsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "docs",
  (handlers) =>
    Effect.gen(function* () {
      const docs = yield* Docs.Docs
      return handlers
        .handle("list", () => docs.list())
        .handle("get", ({ params }) => docs.get(params.id).pipe(dieOnMarkdown))
        .handle("create", ({ payload }) =>
          docs.create(payload).pipe(dieOnMarkdown)
        )
        .handle("update", ({ params, payload }) =>
          docs.update(params.id, payload).pipe(dieOnMarkdown)
        )
        .handle("move", ({ params, payload }) =>
          docs.move(params.id, payload).pipe(dieOnMarkdown)
        )
        .handle("delete", ({ params }) =>
          docs.remove(params.id).pipe(dieOnMarkdown)
        )
        .handle("createFolder", ({ payload }) =>
          docs.createFolder(payload).pipe(dieOnMarkdown)
        )
        .handle("moveFolder", ({ payload }) =>
          docs.moveFolder(payload).pipe(dieOnMarkdown)
        )
        .handle("deleteFolder", ({ query }) =>
          docs.deleteFolder(query).pipe(dieOnMarkdown)
        )
    })
)
