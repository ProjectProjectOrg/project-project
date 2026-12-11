import { MentionChip } from "@pp/ui/editor/mentions/mention-chip"
import { cn } from "@pp/ui/lib/utils"
import { Fragment, type ReactNode } from "react"

import type { DiffTone } from "@/features/tickets/lib/descriptionDiff"
import type { DiffChange } from "@/features/tickets/lib/descriptionPieces"
import type {
  InlinePart,
  InlineSpan
} from "@/features/tickets/lib/inlineMarkdownDiff"
import { m } from "@/paraglide/messages"

const ADDED_WORDS =
  "rounded-xs bg-foreground/11 text-foreground no-underline ring-2 ring-foreground/11 box-decoration-clone"
const REMOVED_WORDS =
  "rounded-xs bg-destructive/12 text-destructive line-through ring-2 ring-destructive/12 box-decoration-clone"
const SAFE_HREF = /^(?:https?:|mailto:|\/|#)/iu
const GUTTER_TONES = {
  changed: ["bg-foreground/45", "bg-foreground/80"],
  removed: ["bg-destructive/65", "bg-destructive"]
} as const
const CHANGE_LABELS = {
  added: m.tickets_history_line_added,
  removed: m.tickets_history_line_removed,
  modified: m.tickets_history_line_changed
} as const

export function GutterBar({
  tone,
  active,
  joinAbove,
  joinBelow = false,
  left = "-0.75rem"
}: Readonly<{
  tone: DiffTone
  active: boolean
  joinAbove?: string
  joinBelow?: boolean
  left?: string
}>) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute w-0.5 rounded-full transition-colors duration-150",
        joinAbove !== undefined && "rounded-t-none",
        joinBelow && "rounded-b-none",
        GUTTER_TONES[tone][active ? 1 : 0]
      )}
      style={{
        left,
        top: joinAbove === undefined ? "0.125rem" : `calc(-1 * ${joinAbove})`,
        bottom: joinBelow ? 0 : "0.125rem"
      }}
    />
  )
}

export function ChangeLabel({ change }: Readonly<{ change: DiffChange }>) {
  return <span className="sr-only">{CHANGE_LABELS[change]()} </span>
}

function SpanContent({ span }: Readonly<{ span: InlineSpan }>) {
  if (span.kind === "break") return <br />
  if (span.kind === "mention")
    return <MentionChip type={span.type} id={span.id} label={span.label} />
  if (span.kind === "code") return <code>{span.text}</code>
  let node: ReactNode = span.text
  if (span.marks?.strong) node = <strong>{node}</strong>
  if (span.marks?.em) node = <em>{node}</em>
  if (span.marks?.strike) node = <s>{node}</s>
  if (span.marks?.href !== undefined && SAFE_HREF.test(span.marks.href))
    node = (
      <a href={span.marks.href} target="_blank" rel="noreferrer">
        {node}
      </a>
    )
  return node
}

const spanLength = (span: InlineSpan) => {
  if (span.kind === "break") return 1
  if (span.kind === "mention") return span.id.length + span.label.length
  return span.text.length
}

export function InlineParts({
  parts
}: Readonly<{ parts: ReadonlyArray<InlinePart> }>) {
  let offset = 0
  let prevKind: InlinePart["kind"] | null = null
  return parts.map((part) => {
    const key = `${part.kind}-${part.span.kind}-${offset}`
    offset += spanLength(part.span) + 1
    if (part.span.kind === "break") {
      if (part.kind !== "removed") prevKind = null
      return part.kind === "removed" ? null : <br key={key} />
    }
    if (part.kind === "same") {
      prevKind = "same"
      return (
        <Fragment key={key}>
          <SpanContent span={part.span} />
        </Fragment>
      )
    }
    if (part.span.kind === "text" && part.span.text.trim() === "") {
      if (part.kind === "added") prevKind = "same"
      return (
        <Fragment key={key}>
          {part.kind === "added" ? part.span.text : ""}
        </Fragment>
      )
    }
    const adjacentChange =
      (prevKind === "removed" && part.kind === "added") ||
      (prevKind === "added" && part.kind === "removed")
    prevKind = part.kind
    return part.kind === "added" ? (
      <ins key={key} className={cn(ADDED_WORDS, adjacentChange && "ml-1.5")}>
        <span className="sr-only">{m.tickets_history_line_added()} </span>
        <SpanContent span={part.span} />
      </ins>
    ) : (
      <del key={key} className={cn(REMOVED_WORDS, adjacentChange && "ml-1.5")}>
        <span className="sr-only">{m.tickets_history_line_removed()} </span>
        <SpanContent span={part.span} />
      </del>
    )
  })
}
