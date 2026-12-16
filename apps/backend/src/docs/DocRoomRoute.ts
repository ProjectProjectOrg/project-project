import * as Access from "@pp/server-core/access/Access"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { CurrentUser, DocId, UserId } from "@pp/shared"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Option from "effect/Option"
import * as Queue from "effect/Queue"
import * as Schema from "effect/Schema"
import * as Socket from "effect/socket/Socket"

import { toWebHeaders } from "../http/toWebHeaders"

export const DOC_ROOM_PATH = "/api/orgs/:orgSlug/projects/:slug/docs/:id/room"

const ROOM_URL =
  /^\/api\/orgs\/([^/]+)\/projects\/([^/]+)\/docs\/([^/]+)\/room$/u

const decodeUserId = Schema.decodeSync(UserId)
const decodeDocId = Schema.decodeUnknownOption(DocId)

const refuse = (status: number) => HttpServerResponse.empty({ status })

// @effect-diagnostics-next-line unstableApiUsage:off
type Outgoing = Uint8Array | Socket.CloseEvent

export const docRoomRoute = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const match = ROOM_URL.exec(new URL(request.url, "http://localhost").pathname)
  const id = decodeDocId(match?.[3])
  if (match === null || Option.isNone(id)) return refuse(404)
  const [, orgSlug = "", slug = ""] = match.map(decodeURIComponent)

  const auth = yield* BetterAuth.BetterAuth
  const session = yield* auth
    .getSession(toWebHeaders(request.headers))
    .pipe(Effect.orElseSucceed(() => null))
  if (session === null) return refuse(401)
  const { id: userId, email, name, username, image, createdAt } = session.user
  const user = {
    id: decodeUserId(userId),
    email,
    name,
    username: username ?? null,
    image: image ?? null,
    createdAt
  } satisfies CurrentUser["Service"]

  const scope = yield* (yield* Access.Access).project(orgSlug, slug).pipe(
    Effect.provideService(CurrentUser, user),
    Effect.orElseSucceed(() => null)
  )
  if (scope === null || !scope.permissions.can({ docs: ["read"] }))
    return refuse(404)

  const rooms = yield* DocRooms.DocRooms
  const socket = yield* request.upgrade
  const writer = yield* socket.writer
  const reader = yield* socket.reader
  const outgoing = yield* Queue.unbounded<Outgoing>()
  yield* Effect.forkScoped(
    Effect.forever(
      Queue.take(outgoing).pipe(Effect.flatMap((chunk) => writer.write(chunk)))
    ).pipe(Effect.ignore)
  )

  const member = yield* rooms.join(
    {
      orgSlug: scope.orgSlug,
      slug: scope.slug,
      projectId: scope.projectId
    },
    id.value,
    { userId: user.id, canWrite: scope.permissions.can({ docs: ["write"] }) },
    {
      send: (frame) => {
        Queue.offerUnsafe(outgoing, frame)
      },
      close: (code, reason) => {
        // @effect-diagnostics-next-line unstableApiUsage:off
        Queue.offerUnsafe(outgoing, new Socket.CloseEvent(code, reason))
      }
    }
  )

  const expiresIn =
    session.session.expiresAt.getTime() - (yield* Clock.currentTimeMillis)
  yield* Effect.forever(
    reader.pull.pipe(
      Effect.flatMap((chunks) =>
        Effect.forEach(
          chunks,
          (chunk) =>
            typeof chunk === "string" ? Effect.void : member.receive(chunk),
          { discard: true }
        )
      )
    )
  ).pipe(
    Effect.timeout(Math.max(0, expiresIn)),
    Effect.ignore,
    Effect.ensuring(member.leave)
  )
  return HttpServerResponse.empty()
}).pipe(Effect.scoped)
