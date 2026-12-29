import type { Ticket } from "@pp/shared"
import * as Equal from "effect/Equal"
import * as Struct from "effect/Struct"

export const sameRowProps = <Props extends Readonly<{ ticket: Ticket }>>(
  previous: Props,
  next: Props
) => {
  const keys = Struct.keys(previous)
  return (
    keys.length === Struct.keys(next).length &&
    keys.every((key) =>
      key === "ticket"
        ? Equal.equals(previous.ticket, next.ticket)
        : previous[key] === next[key]
    )
  )
}
