import * as Access from "@pp/server-core/access/Access"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { CurrentUser, DocId } from "@pp/shared"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Queue from "effect/Queue"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Socket from "effect/socket/Socket"

import { requestSession } from "../http/requestSession"
import { LIVE_STREAM_REVALIDATE } from "../tickets/liveStream"
import { TicketEvents } from "../tickets/TicketEvents"

export const DOC_ROOM_PATH = "/api/orgs/:orgSlug/projects/:slug/docs/:id/room"
export const DOC_ROOM_BACKLOG_BYTES = 16 * 1024 * 1024

const ROOM_URL =
  /^\/api\/orgs\/([^/]+)\/projects\/([^/]+)\/docs\/([^/]+)\/room$/u

const decodeDocId = Schema.decodeUnknownOption(DocId)

const stillTrue = <E, R>(check: Effect.Effect<boolean, E, R>) =>
  check.pipe(
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => false)
  )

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
  const currentSession = requestSession(request, { revalidate: true }).pipe(
    Effect.provideService(BetterAuth.BetterAuth, auth)
  )
  const session = yield* currentSession
  if (session === null) return refuse(401)

  const { viewer } = session
  const access = yield* Access.Access
  const currentScope = access.project(orgSlug, slug).pipe(
    Effect.provideService(CurrentUser, viewer),
    Effect.orElseSucceed(() => null)
  )
  const scope = yield* currentScope
  if (scope === null || !scope.permissions.can({ docs: ["read"] }))
    return refuse(404)

  const canWrite = scope.permissions.can({ docs: ["write"] })

  const events = yield* TicketEvents
  if (!(yield* events.reserve(`docs/${viewer.id}`))) return refuse(429)
  const stillSignedIn = yield* events.revalidating(
    ["doc-session", session.id, viewer.id].join("/"),
    stillTrue(
      Effect.map(
        currentSession,
        (current) =>
          current?.id === session.id && current.viewer.id === viewer.id
      )
    )
  )
  const stillAllowed = yield* events.revalidating(
    ["docs", session.id, scope.projectId, canWrite].join("/"),
    stillTrue(
      Effect.map(
        currentScope,
        (current) =>
          current?.projectId === scope.projectId &&
          current.permissions.can({ docs: ["read"] }) &&
          current.permissions.can({ docs: ["write"] }) === canWrite
      )
    )
  )
  const authorized = Effect.gen(function* () {
    return (yield* stillSignedIn) && (yield* stillAllowed)
  })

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
    { userId: viewer.id, canWrite },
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
    session.expiresAt.getTime() - (yield* Clock.currentTimeMillis)
  const untilUnauthorized = authorized.pipe(
    Effect.repeat({
      schedule: Schedule.spaced(LIVE_STREAM_REVALIDATE),
      while: (allowed) => allowed
    })
  )
  yield* Effect.gen(function* () {
    while (true) {
      const chunks = yield* reader.pull
      for (const chunk of chunks) {
        if (Predicate.isString(chunk)) continue
        if (!(yield* authorized)) return
        yield* member.receive(chunk)
      }
    }
  }).pipe(
    Effect.raceFirst(untilUnauthorized),
    Effect.timeout(Math.max(0, expiresIn)),
    Effect.ignore,
    Effect.ensuring(member.leave)
  )
  return HttpServerResponse.empty()
}).pipe(Effect.scoped)
