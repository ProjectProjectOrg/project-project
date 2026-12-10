import type { TicketActivityActor } from "@pp/shared"

export const actorName = (actor: typeof TicketActivityActor.Encoded) => {
  if (actor.kind === "user") return actor.user.name
  if (actor.kind === "agent") return `${actor.user.name} (${actor.client.name})`
  if (actor.kind === "system") return actor.source
  return actor.displayName
}
