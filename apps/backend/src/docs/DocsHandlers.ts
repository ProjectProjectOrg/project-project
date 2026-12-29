import * as Access from "@pp/server-core/access/Access"
import { writableSpace } from "@pp/server-core/access/docAccess"
import * as Docs from "@pp/server-core/docs/Docs"
import type { DocAccess } from "@pp/server-core/docs/docSpace"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import {
  AppApi,
  CurrentUser,
  type DocId,
  type OrgDocsQuery,
  OrgScope
} from "@pp/shared"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const DocsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "docs",
  (handlers) =>
    Effect.gen(function* () {
      const access = yield* Access.Access
      const docs = yield* Docs.Docs
      const rooms = yield* DocRooms.DocRooms

      const inOrg = (id: DocId) =>
        Effect.flatMap(OrgScope, ({ orgSlug }) => access.doc(orgSlug, id))

      const writableInOrg = (id: DocId) =>
        Effect.flatMap(inOrg(id), writableSpace)

      const chosenSpaces = ({ space: kind, projectSlug }: OrgDocsQuery) =>
        Effect.map(access.docSpaces(), (all) =>
          all.filter(
            ({ space }) =>
              (kind === undefined || space.kind === kind) &&
              (projectSlug === undefined ||
                (space.kind === "project" && space.slug === projectSlug))
          )
        )

      const replaceContent = Effect.fnUntraced(function* (
        found: DocAccess,
        id: DocId,
        content: string
      ) {
        const user = yield* CurrentUser
        yield* rooms.edit(
          found.space,
          id,
          () => Effect.succeed(content),
          `user:${user.id}`
        )
        return yield* docs.get(found, id)
      })

      // Only a head start for the editor: if the room can't be read, the
      // editor waits for its connection instead, so any failure is logged
      // and answered with no snapshot.
      const snapshotOf = ({ space }: DocAccess, id: DocId) =>
        rooms
          .snapshot(space, id)
          .pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.logWarning(
                    "[DocRooms] snapshot failed",
                    id,
                    cause
                  ).pipe(Effect.as(null))
            )
          )

      return handlers
        .handle("spaces", () => Effect.flatMap(access.docSpaces(), docs.spaces))
        .handle("orgList", ({ query }) =>
          Effect.flatMap(chosenSpaces(query), docs.list)
        )
        .handle("orgTextSearch", ({ query }) =>
          Effect.flatMap(chosenSpaces(query), (chosen) =>
            docs.search(chosen, query)
          )
        )
        .handle("orgGet", ({ params }) =>
          inOrg(params.id).pipe(
            Effect.flatMap((found) => docs.get(found, params.id)),
            dieOnMarkdown
          )
        )
        .handle("orgRoomSnapshot", ({ params }) =>
          Effect.flatMap(inOrg(params.id), (found) =>
            snapshotOf(found, params.id)
          )
        )
        .handle("orgCreate", ({ params, payload }) =>
          access
            .docSpace(
              params.orgSlug,
              payload.space === "project"
                ? { kind: payload.space, projectSlug: payload.projectSlug }
                : { kind: payload.space }
            )
            .pipe(
              Effect.flatMap(writableSpace),
              Effect.flatMap((space) => docs.create(space, payload)),
              dieOnMarkdown
            )
        )
        .handle("orgUpdate", ({ params, payload }) =>
          inOrg(params.id).pipe(
            Effect.tap(writableSpace),
            Effect.flatMap((found) =>
              replaceContent(found, params.id, payload.content)
            ),
            dieOnMarkdown
          )
        )
        .handle("orgRename", ({ params, payload }) =>
          writableInOrg(params.id).pipe(
            Effect.flatMap((space) => docs.rename(space, params.id, payload)),
            dieOnMarkdown
          )
        )
        .handle("orgMove", ({ params, payload }) =>
          Effect.gen(function* () {
            const from = yield* writableInOrg(params.id)
            const to =
              payload.targetSpace === undefined
                ? from
                : yield* access
                    .docSpace(
                      params.orgSlug,
                      payload.targetSpace === "project"
                        ? {
                            kind: payload.targetSpace,
                            projectSlug: payload.targetProjectSlug
                          }
                        : { kind: payload.targetSpace }
                    )
                    .pipe(Effect.flatMap(writableSpace))
            return yield* docs.move(from, params.id, {
              space: to,
              parentId: payload.parentId
            })
          }).pipe(dieOnMarkdown)
        )
        .handle("orgPin", ({ params, payload }) =>
          writableInOrg(params.id).pipe(
            Effect.flatMap((space) => docs.pin(space, params.id, payload)),
            dieOnMarkdown
          )
        )
        .handle("orgDelete", ({ params }) =>
          writableInOrg(params.id).pipe(
            Effect.flatMap((space) => docs.remove(space, params.id)),
            dieOnMarkdown
          )
        )
    })
)
