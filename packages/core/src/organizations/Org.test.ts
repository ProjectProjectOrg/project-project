import { it } from "@effect/vitest"
import { OrgScope, type OrgRole, OrgRestoreRejected } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as TestClock from "effect/testing/TestClock"
import { expect } from "vitest"

import { databaseLayer } from "../../test/database"
import { orgScope } from "../access/testing"
import * as Org from "./Org"

const NOW = "2026-05-19T00:00:00.000Z"
const setNow = TestClock.setTime(
  DateTime.toEpochMillis(DateTime.makeUnsafe(NOW))
)

const isoDate = (s: string) => DateTime.toDate(DateTime.makeUnsafe(s))
const nowDate = isoDate(NOW)
const daysBefore = (n: number) =>
  DateTime.toDate(DateTime.subtract(DateTime.makeUnsafe(NOW), { days: n }))
const plusGrace = (d: Date) =>
  DateTime.toDate(DateTime.add(DateTime.fromDateUnsafe(d), { days: 14 }))

interface Capture {
  updateSet?: { deletedAt: Date | null }
  updateWhere?: string
}

interface DbState {
  capture: Capture
}

const makeState = () => {
  const capture: Capture = {}
  return { capture } satisfies DbState
}

const decodeTimestamp = Schema.decodeUnknownSync(Schema.String)

const makeDb = (state: DbState) =>
  databaseLayer(({ sql, params }) =>
    Effect.sync(() => {
      if (sql.startsWith("update")) {
        state.capture.updateWhere = sql
        state.capture.updateSet = {
          deletedAt:
            params[0] === null ? null : isoDate(decodeTimestamp(params[0]))
        }
        return []
      }
      return [["Acme", isoDate("2026-01-01T00:00:00.000Z")]]
    })
  )

const inScope = (
  state: DbState,
  role: OrgRole,
  deletedAt: Date | null = null
) =>
  Effect.provide(
    Layer.merge(
      Org.layer.pipe(Layer.provide(makeDb(state))),
      Layer.succeed(OrgScope, orgScope(role, { deletedAt }))
    )
  )

it.effect(
  "get surfaces the caller's role, permissions, deletedAt and purgeAt",
  () => {
    const deletedAt = daysBefore(3)
    return Effect.gen(function* () {
      const org = yield* Org.Org
      const detail = yield* org.get()
      expect(detail).toStrictEqual({
        id: "org-1",
        slug: "acme",
        name: "Acme",
        role: "admin",
        permissions: orgScope("admin").permissions.grants,
        createdAt: isoDate("2026-01-01T00:00:00.000Z"),
        deletedAt,
        purgeAt: plusGrace(deletedAt)
      })
    }).pipe(inScope(makeState(), "admin", deletedAt))
  }
)

it.effect("softDelete sets deletedAt for an owner", () => {
  const state = makeState()
  return Effect.gen(function* () {
    yield* setNow
    const org = yield* Org.Org
    const detail = yield* org.softDelete()
    expect(detail.deletedAt).toEqual(nowDate)
    expect(detail.purgeAt).toEqual(plusGrace(nowDate))
    expect(state.capture.updateSet?.deletedAt).toEqual(nowDate)
  }).pipe(inScope(state, "owner"))
})

it.effect(
  "restore clears deletedAt for an owner within the grace window",
  () => {
    const state = makeState()
    return Effect.gen(function* () {
      yield* setNow
      const org = yield* Org.Org
      const detail = yield* org.restore()
      expect(detail.deletedAt).toBeNull()
      expect(detail.purgeAt).toBeNull()
      expect(state.capture.updateSet?.deletedAt).toBeNull()
    }).pipe(inScope(state, "owner", daysBefore(5)))
  }
)

it.effect("restore rejects a past-grace org", () =>
  Effect.gen(function* () {
    yield* setNow
    const org = yield* Org.Org
    const error = yield* Effect.flip(org.restore())
    expect(error).toStrictEqual(
      new OrgRestoreRejected({ kind: "grace_expired" })
    )
  }).pipe(inScope(makeState(), "owner", daysBefore(20)))
)

it.effect("restore rejects a live org", () =>
  Effect.gen(function* () {
    yield* setNow
    const org = yield* Org.Org
    const error = yield* Effect.flip(org.restore())
    expect(error).toStrictEqual(new OrgRestoreRejected({ kind: "not_deleted" }))
  }).pipe(inScope(makeState(), "owner"))
)
