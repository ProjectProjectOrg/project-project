import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react"
import type { TicketDetail } from "@pp/shared"
import { linkReferenceDefinitions } from "@pp/ui/editor/markdown-text"
import { TextSwap } from "@pp/ui/text-swap"
import * as Exit from "effect/Exit"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import { useReducedMotion } from "motion/react"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react"

import { AsyncView } from "@/components/shell/AsyncView"
import { ReadFailure } from "@/components/shell/ReadFailure"
import {
  descriptionRevisionRequest,
  descriptionRevisionSettling,
  ticketDescriptionRevision,
  type DescriptionHistoryRequest
} from "@/features/tickets/atoms/ticketDescriptionHistory"
import {
  advanceBodyWriteEpoch,
  ticketBodyDraft,
  ticketRequest,
  updateTicketDetail
} from "@/features/tickets/atoms/ticketDetail"
import { useSettledOnce } from "@/features/tickets/hooks/useSettledOnce"
import { diffDescription } from "@/features/tickets/lib/descriptionDiff"
import {
  formatVersionDate,
  formatVersionTime,
  type DescriptionVersion
} from "@/features/tickets/lib/descriptionHistoryVersions"
import { m } from "@/paraglide/messages"

import { DiffDocument } from "./DiffDocument"
import { HistoryDock } from "./HistoryDock"

export function UnavailablePane({
  version,
  highlight,
  onHighlight,
  canEdit
}: Readonly<{
  version: DescriptionVersion
  highlight: boolean
  onHighlight: (highlight: boolean) => void
  canEdit: boolean
}>) {
  return (
    <PaneShell
      version={version}
      dock={
        <HistoryDock
          versionKey={version.key}
          highlight={highlight}
          highlightDisabled
          onHighlight={onHighlight}
          stepper={null}
          restore={canEdit ? { enabled: false } : null}
        />
      }
    >
      <p className="text-body text-muted-foreground">
        {m.tickets_history_unavailable_body()}
      </p>
    </PaneShell>
  )
}

export function RevisionPane({
  req,
  ticket,
  version,
  highlight,
  onHighlight,
  canEdit,
  onRestored
}: Readonly<{
  req: DescriptionHistoryRequest
  ticket: TicketDetail
  version: DescriptionVersion
  highlight: boolean
  onHighlight: (highlight: boolean) => void
  canEdit: boolean
  onRestored: () => void
}>) {
  const { orgSlug, slug } = req.params
  const revisionReq = descriptionRevisionRequest(req, version.revisionId)
  const result = useAtomValue(ticketDescriptionRevision(revisionReq))
  const refresh = useAtomRefresh(ticketDescriptionRevision(revisionReq))
  const ticketReq = ticketRequest(orgSlug, slug, ticket.id)
  const update = useAtomSet(updateTicketDetail(ticketReq), {
    mode: "promiseExit"
  })
  const setDraft = useAtomSet(ticketBodyDraft(ticketReq))
  const reduceMotion = useReducedMotion() ?? false
  const scroller = useRef<HTMLDivElement>(null)
  const [hunk, setHunk] = useState({ key: version.key, active: 0 })
  const settled = useSettledOnce(
    version.key,
    !useAtomValue(descriptionRevisionSettling(revisionReq))
  )
  const content = settled && AsyncResult.isSuccess(result) ? result.value : null
  const diffable = version.role !== "initial" && content !== null
  const showDiff = highlight && diffable
  const body =
    content === null
      ? null
      : version.side === "from"
        ? content.fromBody
        : content.toBody
  const shown = useMemo(() => {
    if (content === null || body === null) return null
    const from = showDiff ? content.fromBody : body
    const to = showDiff ? content.toBody : body
    return {
      diff: diffDescription(from, to),
      fromReferences: linkReferenceDefinitions(from),
      toReferences: linkReferenceDefinitions(to)
    }
  }, [content, body, showDiff])
  const activeHunk = hunk.key === version.key ? hunk.active : 0
  const hunkCount = showDiff && shown !== null ? shown.diff.hunkCount : 0
  const step = (by: 1 | -1) => {
    if (hunkCount === 0) return
    const next = (activeHunk + by + hunkCount) % hunkCount
    setHunk({ key: version.key, active: next })
    scroller.current
      ?.querySelector(`[data-change-hunk="${next}"]`)
      ?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "center"
      })
  }
  const restore = async (restored: string) => {
    advanceBodyWriteEpoch(ticketReq)
    const exit = await update({ body: restored })
    if (Exit.isSuccess(exit)) {
      setDraft(null)
      onRestored()
    }
    return exit
  }
  return (
    <PaneShell
      version={version}
      scroller={scroller}
      dock={
        <HistoryDock
          versionKey={version.key}
          highlight={highlight}
          highlightDisabled={!diffable}
          onHighlight={onHighlight}
          stepper={
            showDiff
              ? { active: activeHunk, count: hunkCount, onStep: step }
              : null
          }
          restore={
            !canEdit
              ? null
              : body === null || version.role === "current"
                ? { enabled: false }
                : { enabled: true, onRestore: () => restore(body) }
          }
        />
      }
    >
      <AsyncView
        result={result}
        onInitial={() => <DocumentSkeleton />}
        onFailure={(failure) => (
          <ReadFailure failure={failure} onRetry={refresh} />
        )}
        onSuccess={() =>
          shown === null ? (
            <DocumentSkeleton />
          ) : shown.diff.sections.length === 0 ? (
            <p className="text-body text-muted-foreground">
              {m.tickets_history_preview_empty()}
            </p>
          ) : (
            <DiffDocument
              diff={shown.diff}
              activeHunk={showDiff ? activeHunk : null}
              target={{ orgSlug, slug, ticketId: ticket.id }}
              fromReferences={shown.fromReferences}
              toReferences={shown.toReferences}
            />
          )
        }
      />
    </PaneShell>
  )
}

function PaneShell({
  version,
  scroller,
  dock,
  children
}: Readonly<{
  version: DescriptionVersion
  scroller?: RefObject<HTMLDivElement | null>
  dock: ReactNode
  children: ReactNode
}>) {
  const localScroller = useRef<HTMLDivElement>(null)
  const scrollRef = scroller ?? localScroller
  const lastVersionKey = useRef(version.key)
  useEffect(() => {
    if (lastVersionKey.current === version.key) return
    lastVersionKey.current = version.key
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
  }, [version.key, scrollRef])
  return (
    <div className="relative flex min-h-0 min-w-0 flex-col">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto pt-5 pr-7 pb-24 pl-12"
      >
        <div className="mx-auto max-w-3xl">
          <span className="inline-flex h-6 items-center rounded-full border border-border px-2.5 text-caption text-muted-foreground tabular-nums">
            <TextSwap speed="fast">
              {m.tickets_history_version_time({
                date: formatVersionDate(version.occurredAt),
                time: formatVersionTime(version.occurredAt)
              })}
            </TextSwap>
          </span>
          <div className="mt-5 [--block-icon-left:-28px]">{children}</div>
        </div>
      </div>
      {dock}
    </div>
  )
}

function DocumentSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="h-5 skeleton rounded bg-muted/60" />
      ))}
    </div>
  )
}
