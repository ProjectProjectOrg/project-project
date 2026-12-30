// @vitest-environment jsdom
import { TypeKey } from "@pp/shared"
import { act, renderHook } from "@testing-library/react"
import * as Exit from "effect/Exit"
import { expect, it, vi } from "vitest"

import type { DescriptionHandle } from "./DescriptionField"
import { useTemplateSwap, type TypePatch } from "./useTemplateSwap"

const PREVIOUS = "old body"
const SWAPPED = "new body"

const fakeDescription = () => {
  let body = PREVIOUS
  let onEdit: (() => void) | null = null
  const handle: DescriptionHandle = {
    swapTemplate: async () => {
      body = SWAPPED
      return { name: "Bug report", previous: PREVIOUS, swapped: SWAPPED }
    },
    restore: vi.fn<DescriptionHandle["restore"]>((markdown) => {
      body = markdown
    }),
    matches: (markdown) => body === markdown,
    focus: () => {},
    onEdit: (_markdown, callback) => {
      onEdit = callback
      return () => {
        onEdit = null
      }
    }
  }
  const type = (text: string) => {
    body = text
    onEdit?.()
  }
  return { handle, type }
}

const setup = (onPatch: TypePatch) => {
  const description = fakeDescription()
  const hook = renderHook(() => useTemplateSwap(TypeKey.make("feat"), onPatch))
  hook.result.current.descriptionRef.current = description.handle
  return { ...description, hook }
}

it("dismisses the note once the swapped body is edited", async () => {
  const { hook, type } = setup(async () => Exit.succeed(undefined))
  await act(async () =>
    hook.result.current.onTypePatch({ type: TypeKey.make("bug") })
  )
  expect(hook.result.current.note?.name).toBe("Bug report")
  act(() => type("new body, and my notes"))
  expect(hook.result.current.note).toBeNull()
})

it("rolls the body back when the type change fails", async () => {
  const { hook, handle } = setup(async () => Exit.fail("boom"))
  await act(async () =>
    hook.result.current.onTypePatch({ type: TypeKey.make("bug") })
  )
  expect(handle.restore).toHaveBeenCalledWith(PREVIOUS)
  expect(hook.result.current.note).toBeNull()
})

it("keeps what the user typed when the type change fails later", async () => {
  const patch = Promise.withResolvers<Exit.Exit<unknown, unknown>>()
  const { hook, handle, type } = setup(() => patch.promise)
  await act(async () =>
    hook.result.current.onTypePatch({ type: TypeKey.make("bug") })
  )
  act(() => type("my notes"))
  await act(async () => patch.resolve(Exit.fail("boom")))
  expect(handle.restore).not.toHaveBeenCalled()
})

it("undo restores the previous body while it is untouched", async () => {
  const { hook, handle } = setup(async () => Exit.succeed(undefined))
  await act(async () =>
    hook.result.current.onTypePatch({ type: TypeKey.make("bug") })
  )
  act(() => hook.result.current.undo())
  expect(handle.restore).toHaveBeenCalledWith(PREVIOUS)
  expect(hook.result.current.note).toBeNull()
})

it("submits the latest type when a previous selection is waiting for the editor", async () => {
  const loading = Promise.withResolvers<void>()
  const onPatch = vi.fn<TypePatch>(async () => Exit.succeed(undefined))
  const { hook, handle } = setup(onPatch)
  hook.result.current.descriptionRef.current = {
    ...handle,
    swapTemplate: async (_from, to) => {
      if (to === null) return null
      await loading.promise
      return null
    }
  }

  await act(async () => {
    const first = hook.result.current.onTypePatch({ type: TypeKey.make("bug") })
    await hook.result.current.onTypePatch({ type: null })
    loading.resolve()
    await first
  })

  expect(onPatch.mock.calls).toEqual([[{ type: null }]])
})
