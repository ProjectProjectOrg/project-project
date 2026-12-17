import * as TicketActivityFeed from "@pp/server-core/activity/TicketActivityFeed"
import * as Comments from "@pp/server-core/comments/Comments"
import * as TicketSubscriptions from "@pp/server-core/subscriptions/TicketSubscriptions"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import {
  ProjectScope,
  TicketContent,
  TicketContentLine,
  type TicketContentKind,
  type TicketContentRequest,
  type TicketId
} from "@pp/shared"
import * as Effect from "effect/Effect"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const contentBundle = Effect.fnUntraced(function* ({
  ids,
  kinds
}: TicketContentRequest) {
  const scope = yield* ProjectScope
  const tickets = yield* TicketQueries.TicketQueries
  const comments = yield* Comments.Comments
  const activity = yield* TicketActivityFeed.TicketActivityFeed
  const subscriptions = yield* TicketSubscriptions.TicketSubscriptions
  const uniqueKinds = [...new Set(kinds)]
  const uniqueIds = [...new Set(ids)]
  const content = yield* tickets.prepareContent(uniqueIds)
  const read = content.read
  const commentsOf = yield* Effect.cached(comments.prepareList(uniqueIds, read))
  const activityOf = yield* Effect.cached(activity.prepareList(uniqueIds, read))
  const subscribersOf = yield* Effect.cached(
    subscriptions.prepareList(uniqueIds)
  )
  const prepare = (kind: TicketContentKind) => {
    switch (kind) {
      case "Detail":
      case "Children":
      case "Summary":
        return Effect.void
      case "Comments":
        return Effect.asVoid(commentsOf)
      case "Activity":
        return Effect.asVoid(activityOf)
      case "Subscribers":
        return Effect.asVoid(subscribersOf)
    }
    return kind satisfies never
  }
  yield* Effect.forEach(uniqueKinds, prepare, {
    concurrency: "unbounded",
    discard: true
  })
  const load = Effect.fnUntraced(function* (
    kind: TicketContentKind,
    id: TicketId
  ) {
    switch (kind) {
      case "Detail":
        return TicketContent.cases.Detail.make({
          value: yield* content.detail(id)
        })
      case "Comments":
        return TicketContent.cases.Comments.make({
          value: yield* (yield* commentsOf)(id)
        })
      case "Activity":
        return TicketContent.cases.Activity.make({
          value: yield* (yield* activityOf)(id)
        })
      case "Subscribers":
        return TicketContent.cases.Subscribers.make({
          value: yield* (yield* subscribersOf)(id)
        })
      case "Children":
        return TicketContent.cases.Children.make({
          value: yield* content.children(id)
        })
      case "Summary":
        return TicketContent.cases.Summary.make({
          value: yield* content.summary(id)
        })
    }
    return kind satisfies never
  })
  return yield* Effect.forEach(
    uniqueIds.flatMap((id) => uniqueKinds.map((kind) => ({ id, kind }))),
    ({ id, kind }) =>
      load(kind, id).pipe(
        Effect.map((content) =>
          TicketContentLine.cases.Found.make({ id, content })
        ),
        Effect.catchTag("NotFound", () =>
          Effect.succeed(TicketContentLine.cases.Missing.make({ id, kind }))
        ),
        dieOnMarkdown,
        Effect.provideService(ProjectScope, scope)
      ),
    { concurrency: 8 }
  )
})
