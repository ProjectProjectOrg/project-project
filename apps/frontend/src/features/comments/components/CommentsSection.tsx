import { useAtomMount, useAtomValue } from "@effect/atom-react"
import type { TicketId } from "@pp/shared"
import { Button } from "@pp/ui/button"
import { MentionScopeProvider } from "@pp/ui/editor/mentions/scope"
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronRight
} from "@pp/ui/icons"
import { useLocation, useNavigate } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import { AnimatePresence } from "motion/react"
import { use, useMemo, useState } from "react"

import { comments, commentsRequest } from "@/features/comments/atoms/comments"
import { commentThreads } from "@/features/comments/lib/commentThreads"
import {
  useProject,
  useProjectRoute
} from "@/features/projects/hooks/useProject"
import { SubscribeToggle } from "@/features/subscriptions/components/SubscribeToggle"
import {
  ticketActivity,
  ticketActivityRequest
} from "@/features/tickets/atoms/ticketActivity"
import { TicketLayoutContext } from "@/features/tickets/components/ticket-page/ticketLayout"
import { TicketTimeline } from "@/features/tickets/components/TicketTimeline"
import { useActivityOrder } from "@/features/tickets/hooks/useActivityOrder"
import { useTicketParticipants } from "@/features/tickets/hooks/useTicketParticipants"
import { ticketContentKey } from "@/features/tickets/lib/ticketContent"
import { useProjectActor } from "@/hooks/useActor"
import { m } from "@/paraglide/messages"

import { CommentComposer } from "./CommentComposer"
import { CommentThread } from "./CommentThread"

export function CommentsSection({
  ticketId
}: Readonly<{ ticketId: TicketId }>) {
  const { orgSlug, slug } = useProjectRoute()
  const req = commentsRequest(orgSlug, slug, ticketId)
  const result = useAtomValue(comments(req))
  useAtomMount(ticketActivity(ticketActivityRequest(orgSlug, slug, ticketId)))
  const project = useProject()
  const involved = useTicketParticipants(ticketId)
  const canComment = useProjectActor().call("ticketComments", "create")
  const [order, setOrder] = useActivityOrder()
  const hash = useLocation({ select: (location) => location.hash })
  const pane = use(TicketLayoutContext) === "pane"
  const [open, setOpen] = useState(!pane || hash !== "")
  const navigate = useNavigate()
  const [linked, setLinked] = useState(hash)
  if (hash !== linked) {
    setLinked(hash)
    if (hash !== "") setOpen(true)
  }

  const rows = Result.isSuccess(result) ? result.value : undefined
  if (!open && rows?.some((row) => row.pending || row.failed !== null))
    setOpen(true)
  const threads = useMemo(
    () =>
      commentThreads(rows ?? []).map((thread) => ({
        key: thread.root.key,
        at: thread.root.comment.createdAt,
        lastAt: (thread.replies.at(-1) ?? thread.root).comment.createdAt,
        appear: thread.root.pending,
        value: thread
      })),
    [rows]
  )

  const orderLabel =
    order === "asc"
      ? m.tickets_activity_order_oldest()
      : m.tickets_activity_order_newest()
  const OrderIcon = order === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow

  return (
    <MentionScopeProvider
      scope={{
        orgSlug,
        slug,
        members: project.members,
        involved,
        projectKey: project.key
      }}
    >
      <section className="flex flex-col gap-3 [--fs-body:13px] [--lh-body:20px] [--text-body--line-height:20px] [--text-body:13px]">
        <div className="flex items-center gap-1 pl-(--ticket-box-offset)">
          {pane ? (
            <h2 className="-ml-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => {
                  setOpen(!open)
                  if (open && hash !== "")
                    void navigate({
                      to: ".",
                      search: (previous) => previous,
                      hash: "",
                      replace: true
                    })
                }}
                className="group focus-ring inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-title-compact/5 text-muted-foreground transition-[color,background-color,scale] duration-100 outline-none [corner-shape:var(--button-corner)] hover:bg-hover hover:text-foreground active:scale-97"
              >
                <span className="text-foreground">
                  {m.tickets_activity_tab()}
                </span>
                {threads.length > 0 && (
                  <span className="tabular-nums">{threads.length}</span>
                )}
                <ChevronRight
                  className="size-3.5 transition-transform group-aria-expanded:rotate-90"
                  strokeWidth={1.75}
                  aria-hidden
                />
              </button>
            </h2>
          ) : (
            <h2 className="text-title-compact/5 text-foreground">
              {m.tickets_activity_tab()}
            </h2>
          )}
          <Button
            type="button"
            variant="ghost"
            size="square-7"
            onClick={() => setOrder(order === "asc" ? "desc" : "asc")}
            aria-label={orderLabel}
            title={orderLabel}
          >
            <OrderIcon className="size-4" strokeWidth={1.75} />
          </Button>
          <SubscribeToggle ticketId={ticketId} className="mr-2 ml-auto" />
        </div>
        <div className="flex flex-col gap-4">
          {open && (
            <TicketTimeline
              key={ticketContentKey({ orgSlug, slug, id: ticketId })}
              ticketId={ticketId}
              order={order}
              comments={threads}
              renderComment={({ value: thread }) => (
                <AnimatePresence initial={true}>
                  <CommentThread
                    thread={thread}
                    ticketId={ticketId}
                    canReply={canComment}
                  />
                </AnimatePresence>
              )}
            />
          )}
          {Result.isFailure(result) && (
            <p className="text-body text-destructive">
              {m.comments_load_failed()}
            </p>
          )}
          {canComment && (
            <div className={order === "desc" ? "order-first" : undefined}>
              <CommentComposer ticketId={ticketId} />
            </div>
          )}
        </div>
      </section>
    </MentionScopeProvider>
  )
}
