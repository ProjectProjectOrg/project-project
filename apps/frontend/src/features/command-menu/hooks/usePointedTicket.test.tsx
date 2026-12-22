// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react"
import { TicketId } from "@pp/shared"
import { makeTicket } from "@pp/shared/tickets/testing"
import { act, cleanup, renderHook } from "@testing-library/react"
import * as Registry from "effect/reactivity/AtomRegistry"
import { afterEach, expect, it, vi } from "vitest"

import {
  sprintSectionsRequest,
  sprintSectionsTicketUpdates
} from "@/features/tickets/atoms/sprintSections"
import type { TicketEdit } from "@/features/tickets/lib/ticketPatch"

import { pointedTicket } from "../atoms/commandMenu"
import { usePointedTicket } from "./usePointedTicket"

const registry = Registry.make()

afterEach(() => {
  cleanup()
  registry.dispose()
})

it("edits the pointed row through its view, also when handed all the view's updates", () => {
  const patch = vi.fn<(edit: TicketEdit) => void>()
  const row = makeTicket({ id: TicketId.make("T-3") })
  const updates = sprintSectionsTicketUpdates(
    sprintSectionsRequest("acme", "app", { sort: { key: "id", dir: "asc" } })
  )
  const { result } = renderHook(
    () => usePointedTicket("acme", "app", row, patch, updates),
    {
      wrapper: ({ children }) => (
        <RegistryContext.Provider value={registry}>
          {children}
        </RegistryContext.Provider>
      )
    }
  )

  act(() => result.current.onFocus())
  registry.get(pointedTicket)?.patch({ priority: "high" })

  expect(patch).toHaveBeenCalledWith({ priority: "high" })
})
