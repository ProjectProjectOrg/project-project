import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { Keys, projectScope } from "./keys"
import {
  ECHO_WINDOW_MS,
  fireMutation,
  viewMutation,
  withoutEchoes
} from "./viewMutation"

const scope = projectScope("acme", "echo")
const own = Keys.tags(scope)
const other = Keys.statuses(scope)
const start = Date.UTC(2026, 11, 9, 12)

let registry = AtomRegistry.make()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(start)
  registry = AtomRegistry.make()
})

afterEach(() => {
  registry.dispose()
  vi.useRealTimers()
})

const publishOwn = () =>
  fireMutation(
    registry,
    viewMutation(
      Atom.optimistic(
        Atom.make<AsyncResult.AsyncResult<number>>(AsyncResult.success(0))
      ),
      {
        name: "publishOwn",
        predict: (value, _input: void) => value,
        call: () => Effect.void,
        confirm: (value) => value,
        publish: () => [own]
      }
    ),
    undefined
  )

it("drops the echo of a key this tab just published and keeps the rest", async () => {
  await publishOwn()
  expect(withoutEchoes(registry, [own, other])).toEqual([other])
})

it("drops only one echo per publish, so a later change to the same key gets through", async () => {
  await publishOwn()
  withoutEchoes(registry, [own])
  expect(withoutEchoes(registry, [own])).toEqual([own])
})

it("does not stack extra tokens when two publishes coalesce into one stream batch", async () => {
  await publishOwn()
  await publishOwn()
  expect(withoutEchoes(registry, [own])).toEqual([])
  expect(withoutEchoes(registry, [own])).toEqual([own])
})

it("lets the key through once the echo window has passed", async () => {
  await publishOwn()
  vi.setSystemTime(start + ECHO_WINDOW_MS)
  expect(withoutEchoes(registry, [own])).toEqual([own])
})
