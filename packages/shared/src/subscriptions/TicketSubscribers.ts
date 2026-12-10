import * as Schema from "effect/Schema"

import { UserSummary } from "../auth/User"

export const TicketSubscribers = Schema.Struct({
  subscribed: Schema.Boolean,
  subscribers: Schema.Array(UserSummary)
})
export type TicketSubscribers = typeof TicketSubscribers.Type
