import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { AppApi, CurrentUser, ProjectScope } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const DocsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "docs",
  (handlers) =>
    Effect.gen(function* () {
      const docs = yield* Docs.Docs
      const rooms = yield* DocRooms.DocRooms
      return handlers
        .handle("list", () => docs.list())
        .handle("textSearch", ({ query }) => docs.search(query))
        .handle("get", ({ params }) =>
          Effect.gen(function* () {
            const scope = yield* ProjectScope
            const doc = yield* docs.get(params.id)
            const room = yield* rooms.snapshot(
              {
                orgSlug: scope.orgSlug,
                slug: scope.slug,
                projectId: scope.projectId
              },
              params.id
            )
            return { ...doc, room }
          }).pipe(dieOnMarkdown)
        )
        .handle("create", ({ payload }) =>
          docs.create(payload).pipe(dieOnMarkdown)
        )
        .handle("update", ({ params, payload }) =>
          Effect.gen(function* () {
            const scope = yield* ProjectScope
            const user = yield* CurrentUser
            yield* rooms.edit(
              {
                orgSlug: scope.orgSlug,
                slug: scope.slug,
                projectId: scope.projectId
              },
              params.id,
              () => Effect.succeed(payload.content),
              `user:${user.id}`
            )
            return yield* docs.get(params.id)
          }).pipe(dieOnMarkdown)
        )
        .handle("rename", ({ params, payload }) =>
          docs.rename(params.id, payload).pipe(dieOnMarkdown)
        )
        .handle("move", ({ params, payload }) =>
          docs.move(params.id, payload).pipe(dieOnMarkdown)
        )
        .handle("pin", ({ params, payload }) =>
          docs.pin(params.id, payload).pipe(dieOnMarkdown)
        )
        .handle("delete", ({ params }) =>
          docs.remove(params.id).pipe(dieOnMarkdown)
        )
    })
)
