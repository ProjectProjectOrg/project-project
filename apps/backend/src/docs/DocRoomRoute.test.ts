import { it } from "@effect/vitest"
import * as Access from "@pp/server-core/access/Access"
import { projectDocAccess } from "@pp/server-core/access/docAccess"
import { projectScope } from "@pp/server-core/access/testing"
import * as BetterAuth from "@pp/server-core/auth/BetterAuth"
import * as DocRooms from "@pp/server-core/docs/rooms/DocRooms"
import { NotFound, type Role } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { HttpServerRequest } from "effect/http"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Socket from "effect/socket/Socket"
import * as TestClock from "effect/testing/TestClock"
import { describe, expect } from "vitest"

import { sharedRevalidation } from "../tickets/liveStream"
import { TicketEvents } from "../tickets/TicketEvents"
import { docRoomRoute } from "./DocRoomRoute"

const epoch = DateTime.toDate(DateTime.makeUnsafe(0))
const nextDay = DateTime.toDate(DateTime.makeUnsafe(86_400_000))

type Live = {
  role: Role | null
  signedIn: boolean
  stalled: boolean
  joined: boolean
}

const openRoom = Effect.fnUntraced(function* (reserved = true) {
  const live: Live = {
    role: "developer",
    signedIn: true,
    stalled: false,
    joined: false
  }
  const received: Array<Uint8Array> = []
  const incoming = yield* Queue.unbounded<Uint8Array>()
  const revalidating = yield* sharedRevalidation
  // @effect-diagnostics-next-line unstableApiUsage:off
  const socket = Socket.make({
    reader: Effect.succeed({
      pull: Effect.map(Queue.take(incoming), (frame) => [frame] as const),
      upgrade: () => Effect.void
    }),
    writer: Effect.succeed({
      write: () => Effect.void,
      writeAll: () => Effect.void
    })
  })
  const request = Object.defineProperty(
    HttpServerRequest.fromWeb(
      new Request("http://localhost/api/orgs/acme/docs/abcd1234/room")
    ),
    "upgrade",
    { value: Effect.succeed(socket) }
  )
  const route = yield* docRoomRoute.pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, request),
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(BetterAuth.BetterAuth, {
          getSession: () =>
            Effect.sync(() =>
              live.signedIn
                ? {
                    user: {
                      id: "user-1",
                      email: "ada@example.test",
                      name: "Ada",
                      createdAt: epoch
                    },
                    session: { id: "session-1", expiresAt: nextDay }
                  }
                : null
            )
        }),
        Layer.mock(Access.Access, {
          doc: () =>
            Effect.suspend(() =>
              live.stalled
                ? Effect.never
                : live.role === null
                  ? Effect.fail(new NotFound())
                  : Effect.succeed(
                      projectDocAccess(
                        projectScope("member", live.role, { slug: "web" })
                      )
                    )
            )
        }),
        Layer.mock(TicketEvents, {
          reserve: () => Effect.succeed(reserved),
          revalidating
        }),
        Layer.mock(DocRooms.DocRooms, {
          join: () =>
            Effect.sync(() => {
              live.joined = true
              return {
                receive: (frame) =>
                  Effect.sync(() => {
                    received.push(frame)
                  }),
                leave: Effect.sync(() => {
                  live.joined = false
                })
              }
            })
        })
      )
    ),
    Effect.forkScoped
  )
  yield* TestClock.adjust("1 second")
  expect(live.joined).toBe(reserved)
  return {
    live,
    route,
    received,
    send: Queue.offer(incoming, new Uint8Array([0]))
  }
})

describe("docRoomRoute", () => {
  it.effect("keeps a member's room open while their access is unchanged", () =>
    Effect.gen(function* () {
      const room = yield* openRoom()
      yield* TestClock.adjust("5 minutes")
      yield* room.send
      yield* TestClock.adjust("1 second")
      expect(room.live.joined).toBe(true)
      expect(room.received).toHaveLength(1)
    })
  )

  it.effect.each([
    { reason: "removed from the project", change: { role: null } },
    { reason: "made a read-only client", change: { role: "client" } },
    { reason: "signed out", change: { signedIn: false } },
    { reason: "impossible to check", change: { stalled: true } }
  ] as const)(
    "closes the room of an idle member who was $reason",
    ({ change }) =>
      Effect.gen(function* () {
        const room = yield* openRoom()
        Object.assign(room.live, change)
        yield* TestClock.adjust("30 seconds")
        expect(room.live.joined).toBe(false)
      })
  )

  it.effect("refuses a member who already has too many rooms open", () =>
    Effect.gen(function* () {
      const { route } = yield* openRoom(false)
      expect((yield* Fiber.join(route)).status).toBe(429)
    })
  )

  it.effect("drops an edit sent after access was removed", () =>
    Effect.gen(function* () {
      const room = yield* openRoom()
      yield* TestClock.adjust("13 seconds")
      room.live.role = null
      yield* TestClock.adjust("1 second")
      yield* room.send
      yield* TestClock.adjust("1 second")
      expect(room.received).toHaveLength(0)
      expect(room.live.joined).toBe(false)
    })
  )
})
