import {
  type ProjectScope,
  T3CodeAssigneeRefused,
  t3CodeAssigneeOwner
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"

export const T3CodeAssignees = Context.Reference<
  Readonly<{
    connected: (userId: string) => Effect.Effect<boolean>
    assigned: (ticketId: string) => Effect.Effect<void, never, ProjectScope>
  }>
>("@pp/server-core/tickets/T3CodeAssignees", {
  defaultValue: () => ({
    connected: () => Effect.succeed(false),
    assigned: () => Effect.void
  })
})

export const checkT3CodeAssignees = Effect.fn("checkT3CodeAssignees")(
  function* (
    userId: string,
    before: ReadonlyArray<string>,
    after: ReadonlyArray<string>
  ) {
    const added = after.filter(
      (id) => !before.includes(id) && t3CodeAssigneeOwner(id) !== null
    )
    const removed = before.filter(
      (id) => !after.includes(id) && t3CodeAssigneeOwner(id) !== null
    )
    const notYours = [...added, ...removed].filter(
      (id) => t3CodeAssigneeOwner(id) !== userId
    )
    if (notYours.length > 0) {
      return yield* new T3CodeAssigneeRefused({
        assigneeIds: notYours,
        reason: "not_yours"
      })
    }
    if (added.length === 0) return false
    const t3code = yield* T3CodeAssignees
    if (!(yield* t3code.connected(userId))) {
      return yield* new T3CodeAssigneeRefused({
        assigneeIds: added,
        reason: "not_connected"
      })
    }
    return true
  }
)

export const startAssignedT3Code = (ticketId: string) =>
  Effect.flatMap(T3CodeAssignees, (t3code) => t3code.assigned(ticketId))
