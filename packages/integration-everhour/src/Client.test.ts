import { it } from "@effect/vitest"
import { EverhourError, EverhourProjectAccessDenied } from "@pp/shared"
import { testHttpClient } from "@pp/shared/http/testing"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import { describe, expect, vi } from "vitest"

import * as Client from "./Client"

const isEverhourError = Schema.is(EverhourError)
const isEverhourProjectAccessDenied = Schema.is(EverhourProjectAccessDenied)

const jsonResponse = (body: Schema.Json) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  })

const rateLimited = (retryAfterSeconds: number) =>
  new Response(JSON.stringify({ code: 429, message: "Too Many Requests" }), {
    status: 429,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": String(retryAfterSeconds)
    }
  })

const wire = { id: 277062174, user: 42, date: "2026-10-23", time: 60 }

type Handler = (request: Request) => Promise<Response>

const everhourLive = (everhourApi: Handler) =>
  Client.layer.pipe(Layer.provide(testHttpClient(everhourApi)))

describe("EverhourLive response decoding", () => {
  it.effect("rejects a malformed successful response", () =>
    Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const error = yield* Effect.flip(everhour.getCurrentUser("api-key"))
      expect(isEverhourError(error)).toBe(true)
    }).pipe(
      Effect.provide(everhourLive(async () => jsonResponse({ id: null })))
    )
  )

  it.effect("treats an omitted project user list as unknown, not empty", () =>
    Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const project = yield* everhour.getProject("api-key", "ev:1")
      expect(project.users).toBeNull()
    }).pipe(
      Effect.provide(
        everhourLive(async () => jsonResponse({ id: "ev:1", name: "Website" }))
      )
    )
  )

  it.effect("reports time on an unassigned project as access denied", () =>
    Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const error = yield* Effect.flip(
        everhour.addTime("api-key", {
          task: "ev:197217677721262",
          time: 60,
          date: "2026-10-23"
        })
      )
      expect(isEverhourProjectAccessDenied(error)).toBe(true)
    }).pipe(
      Effect.provide(
        everhourLive(
          async () =>
            new Response(
              JSON.stringify({
                code: 400,
                message:
                  "Time tracking is limited, since task #7197217677721262 belongs to the projects you don't have access to",
                errorType: "task_provider_no_task_access"
              }),
              { status: 400, headers: { "Content-Type": "application/json" } }
            )
        )
      )
    )
  )

  it.effect("retries a rate-limited request after Retry-After", () => {
    const everhourApi = vi
      .fn<Handler>()
      .mockResolvedValueOnce(rateLimited(2))
      .mockResolvedValueOnce(
        jsonResponse({ id: 42, name: "Luuk", email: null })
      )
    return Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const pending = yield* everhour
        .getCurrentUser("api-key")
        .pipe(Effect.forkChild)
      yield* TestClock.adjust("1 second")
      expect(everhourApi).toHaveBeenCalledTimes(1)
      yield* TestClock.adjust("2 seconds")
      const user = yield* Fiber.join(pending)
      expect(user.id).toBe("42")
      expect(everhourApi).toHaveBeenCalledTimes(2)
    }).pipe(Effect.provide(everhourLive(everhourApi)))
  })

  it.effect("gives up on a request Everhour never answers", () =>
    Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const pending = yield* everhour
        .getCurrentUser("api-key")
        .pipe(Effect.flip, Effect.forkChild)
      yield* TestClock.adjust("31 seconds")
      const error = yield* Fiber.join(pending)
      expect(error).toMatchObject({
        _tag: "EverhourError",
        message: "Everhour did not respond in time"
      })
    }).pipe(Effect.provide(everhourLive(() => new Promise<Response>(() => {}))))
  )

  it.effect("fails at once when Everhour asks to wait over ten seconds", () => {
    const everhourApi = vi.fn<Handler>(async () => rateLimited(30))
    return Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const error = yield* Effect.flip(everhour.getCurrentUser("api-key"))
      expect(error).toMatchObject({
        _tag: "EverhourRateLimited",
        retryAfterSeconds: 30
      })
      expect(everhourApi).toHaveBeenCalledTimes(1)
    }).pipe(Effect.provide(everhourLive(everhourApi)))
  })

  it.effect("tells whether a timer is running, and on which task", () => {
    const everhourApi = vi
      .fn<Handler>()
      .mockResolvedValueOnce(
        jsonResponse({
          status: "active",
          duration: 60,
          startedAt: "2026-10-23 12:42:59",
          task: { id: "ev:task-dev", name: "Development" },
          user: { id: 1447327, name: "Dev" }
        })
      )
      .mockResolvedValueOnce(jsonResponse({ status: "stopped" }))
    return Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      expect(yield* everhour.currentTimer("api-key")).toMatchObject({
        status: "active",
        taskId: "ev:task-dev"
      })
      expect(yield* everhour.currentTimer("api-key")).toMatchObject({
        status: "stopped",
        taskId: null
      })
    }).pipe(Effect.provide(everhourLive(everhourApi)))
  })

  it.effect("returns the record a stopped timer saved, with its history", () =>
    Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const record = yield* everhour.stopTimer("api-key")
      expect(record).toEqual({
        id: "277062174",
        taskId: null,
        userId: "1447327",
        seconds: 60,
        date: "2026-10-23",
        comment: "T-1 — Fix the thing",
        history: [{ id: "473389371", seconds: 60 }]
      })
    }).pipe(
      Effect.provide(
        everhourLive(async () =>
          jsonResponse({
            status: "stopped",
            taskTime: {
              user: 1447327,
              history: [
                { id: 473389371, time: 60, previousTime: 0, action: "TIMER" }
              ],
              id: 277062174,
              date: "2026-10-23",
              time: 60,
              comment: "T-1 — Fix the thing"
            }
          })
        )
      )
    )
  )
  for (const operation of ["log", "stop"] as const) {
    it.effect(`recovers omitted history for ${operation}ged time`, () => {
      const everhourApi = vi
        .fn<Handler>()
        .mockResolvedValueOnce(
          jsonResponse(operation === "log" ? wire : { taskTime: wire })
        )
        .mockResolvedValueOnce(
          jsonResponse([
            { ...wire, history: [{ id: 101, time: 60, previousTime: 0 }] }
          ])
        )
      return Effect.gen(function* () {
        const everhour = yield* Client.Everhour
        const record = yield* operation === "log"
          ? everhour.addTime("api-key", {
              task: "task",
              time: 60,
              date: wire.date
            })
          : everhour.stopTimer("api-key")
        expect(record?.history).toEqual([{ id: "101", seconds: 60 }])
        expect(everhourApi).toHaveBeenCalledTimes(2)
        const request = everhourApi.mock.calls[1]?.[0]
        expect(request?.url).toContain(
          "/users/42/time?from=2026-10-23&to=2026-10-23&limit=100&page=1"
        )
      }).pipe(Effect.provide(everhourLive(everhourApi)))
    })
  }

  for (const operation of ["log", "stop"] as const) {
    it.effect(
      `fails when ${operation}ged time's history cannot be recovered`,
      () => {
        const everhourApi = vi
          .fn<Handler>()
          .mockResolvedValueOnce(
            jsonResponse(operation === "log" ? wire : { taskTime: wire })
          )
          .mockResolvedValueOnce(jsonResponse([wire]))
        return Effect.gen(function* () {
          const everhour = yield* Client.Everhour
          const error = yield* Effect.flip(
            operation === "log"
              ? everhour.addTime("api-key", {
                  task: "task",
                  time: 60,
                  date: wire.date
                })
              : everhour.stopTimer("api-key")
          )
          expect(error).toMatchObject({
            _tag: "EverhourError",
            message: "Everhour did not return history for the saved time record"
          })
        }).pipe(Effect.provide(everhourLive(everhourApi)))
      }
    )
  }
  it.effect("finds saved history past the first page of a user's day", () => {
    const everhourApi = vi
      .fn<Handler>()
      .mockResolvedValueOnce(jsonResponse(wire))
      .mockResolvedValueOnce(
        jsonResponse(
          Array.from({ length: 100 }, (_, index) => ({
            ...wire,
            id: index + 1
          }))
        )
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { ...wire, history: [{ id: 101, time: 60, previousTime: 0 }] }
        ])
      )
    return Effect.gen(function* () {
      const everhour = yield* Client.Everhour
      const record = yield* everhour.addTime("api-key", {
        task: "task",
        time: 60,
        date: wire.date
      })
      expect(record.history).toEqual([{ id: "101", seconds: 60 }])
      expect(everhourApi).toHaveBeenCalledTimes(3)
      const request = everhourApi.mock.calls[2]?.[0]
      expect(request?.url).toContain("page=2")
    }).pipe(Effect.provide(everhourLive(everhourApi)))
  })
  for (const operation of ["log", "stop"] as const) {
    it.effect(
      `recovers ${operation}ged time from the mutation snapshot when a later write appears`,
      () => {
        const everhourApi = vi
          .fn<Handler>()
          .mockResolvedValueOnce(
            jsonResponse(operation === "log" ? wire : { taskTime: wire })
          )
          .mockResolvedValueOnce(
            jsonResponse([
              {
                ...wire,
                time: 180,
                history: [
                  { id: 101, time: 60, previousTime: 0 },
                  { id: 102, time: 120, previousTime: 60 }
                ]
              }
            ])
          )
        return Effect.gen(function* () {
          const everhour = yield* Client.Everhour
          const record = yield* operation === "log"
            ? everhour.addTime("api-key", {
                task: "task",
                time: 60,
                date: wire.date
              })
            : everhour.stopTimer("api-key")
          expect(record?.seconds).toBe(60)
          expect(record?.history).toEqual([{ id: "101", seconds: 60 }])
        }).pipe(Effect.provide(everhourLive(everhourApi)))
      }
    )
  }

  it.effect(
    "rejects recovery when several entries match the mutation total",
    () =>
      Effect.gen(function* () {
        const everhour = yield* Client.Everhour
        const error = yield* Effect.flip(
          everhour.addTime("api-key", {
            task: "task",
            time: 60,
            date: wire.date
          })
        )
        expect(error._tag).toBe("EverhourError")
      }).pipe(
        Effect.provide(
          everhourLive(
            vi
              .fn<Handler>()
              .mockResolvedValueOnce(jsonResponse(wire))
              .mockResolvedValueOnce(
                jsonResponse([
                  {
                    ...wire,
                    history: [
                      { id: 101, time: 60, previousTime: 0 },
                      { id: 102, time: -60, previousTime: 60 },
                      { id: 103, time: 60, previousTime: 0 }
                    ]
                  }
                ])
              )
          )
        )
      )
  )
})
