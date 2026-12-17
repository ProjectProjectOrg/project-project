import * as Docs from "@pp/server-core/docs/Docs"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { AppApi, CurrentUser, ProjectScope } from "@pp/shared"
import * as Cause from "effect/Cause"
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
      return (
        handlers
          .handle("list", () => docs.list())
          .handle("textSearch", ({ query }) => docs.search(query))
          .handle("get", ({ params }) =>
            docs.get(params.id).pipe(dieOnMarkdown)
          )
          // Only a head start for the editor: if the room can't be read, the
          // editor waits for its connection instead, so any failure is logged
          // and answered with no snapshot.
          .handle("roomSnapshot", ({ params }) =>
            Effect.gen(function* () {
              const scope = yield* ProjectScope
              return yield* rooms.snapshot(
                {
                  orgSlug: scope.orgSlug,
                  slug: scope.slug,
                  projectId: scope.projectId
                },
                params.id
              )
            }).pipe(
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.interrupt
                  : Effect.logWarning(
                      "[DocRooms] snapshot failed",
                      params.id,
                      cause
                    ).pipe(Effect.as(null))
              )
            )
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
      )
    })
)
