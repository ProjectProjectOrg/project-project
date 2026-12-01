import { extractMentionLinks, t3CodeAssigneeOwner } from "@pp/shared"

import { parseCommentsRegion } from "../comments/comments-region"
import type * as TicketDocs from "../tickets/TicketDocs"

export type SubscriptionReason =
  | "created"
  | "commented"
  | "assigned"
  | "mentioned"

export type SubscriptionIntent = Readonly<{
  ticketId: string
  userId: string
  reason: SubscriptionReason
}>

export type SubscriptionSource = Pick<
  TicketDocs.TicketDocument,
  "id" | "createdBy" | "assignees" | "body" | "commentsRegion"
>

export type CommentChange = Readonly<{
  commentId: string
  authorId: string | null
  native: boolean
  isNew: boolean
  mentioned: ReadonlyArray<string>
}>

export const overridesUnsubscribe = (reason: SubscriptionReason) =>
  reason === "assigned" || reason === "mentioned"

const mentionCounts = (markdown: string) => {
  const counts = new Map<string, number>()
  for (const link of extractMentionLinks(markdown)) {
    if (link.parsed?.type !== "user") continue
    counts.set(link.parsed.id, (counts.get(link.parsed.id) ?? 0) + 1)
  }
  return counts
}

export const newlyMentioned = (before: string, after: string) => {
  if (before === after) return []
  const previous = mentionCounts(before)
  return [...mentionCounts(after)]
    .filter(([userId, count]) => count > (previous.get(userId) ?? 0))
    .map(([userId]) => userId)
}

export const commentChanges = (before: string, after: string) => {
  if (before === after) return []
  const previous = new Map(
    parseCommentsRegion(before).map((block) => [block.id, block.body])
  )
  const blocks = parseCommentsRegion(after)
  const replyTo = new Map(blocks.map((block) => [block.id, block.replyTo]))
  const threadOf = (block: (typeof blocks)[number]) =>
    block.replyTo === undefined
      ? block.id
      : (replyTo.get(block.replyTo) ?? block.replyTo)
  return blocks.flatMap((block) => {
    const earlier = previous.get(block.id)
    if (earlier === block.body) return []
    return [
      {
        commentId: block.id,
        threadId: threadOf(block),
        authorId: block.author.kind === "user" ? block.author.userId : null,
        native: block.origin === "native",
        isNew: earlier === undefined,
        mentioned: newlyMentioned(earlier ?? "", block.body)
      }
    ]
  })
}

const people = (assignees: ReadonlyArray<string>) =>
  assignees.map((id) => t3CodeAssigneeOwner(id) ?? id)

export const subscriptionIntents = (
  before: SubscriptionSource | null,
  after: SubscriptionSource,
  comments = commentChanges(before?.commentsRegion ?? "", after.commentsRegion)
) => {
  const previousAssignees = new Set<string>(people(before?.assignees ?? []))
  const candidates = [
    ...(before === null
      ? [{ userId: after.createdBy, reason: "created" as const }]
      : []),
    ...people(after.assignees)
      .filter((userId) => !previousAssignees.has(userId))
      .map((userId) => ({ userId, reason: "assigned" as const })),
    ...newlyMentioned(before?.body ?? "", after.body).map((userId) => ({
      userId,
      reason: "mentioned" as const
    })),
    ...comments.flatMap((comment) => [
      ...(comment.isNew && comment.authorId !== null
        ? [{ userId: comment.authorId, reason: "commented" as const }]
        : []),
      ...comment.mentioned.map((userId) => ({
        userId,
        reason: "mentioned" as const
      }))
    ])
  ]
  const byUser = new Map<string, SubscriptionReason>()
  for (const { userId, reason } of candidates) {
    const current = byUser.get(userId)
    if (
      current === undefined ||
      (!overridesUnsubscribe(current) && overridesUnsubscribe(reason))
    )
      byUser.set(userId, reason)
  }
  return [...byUser].map(([userId, reason]) => ({
    ticketId: after.id,
    userId,
    reason
  }))
}
