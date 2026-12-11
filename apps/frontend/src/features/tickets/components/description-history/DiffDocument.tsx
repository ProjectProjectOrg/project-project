import { Checkbox } from "@pp/ui/checkbox"
import { BlockFrame } from "@pp/ui/editor/blocks/block-frame"
import { MarkdownSegment } from "@pp/ui/editor/markdown"
import { MentionChip } from "@pp/ui/editor/mentions/mention-chip"
import { cn } from "@pp/ui/lib/utils"
import { Fragment, useId, type ReactNode } from "react"

import {
  sameRunMarkdown,
  type DescriptionDiff,
  type DiffRun,
  type DiffSection,
  type DiffUnit,
  type InlinePart,
  type InlineSpan,
  type UnitChange
} from "@/features/tickets/lib/descriptionDiff"
import { m } from "@/paraglide/messages"

const ADDED_WORDS =
  "rounded-xs bg-foreground/11 px-1 py-px text-foreground no-underline"
const REMOVED_WORDS =
  "rounded-xs bg-destructive/12 px-1 py-px text-destructive line-through"
const ROW_TONES = {
  added: "-mx-2 rounded-md bg-foreground/7 px-2 py-0.5",
  removed:
    "-mx-2 rounded-md bg-destructive/10 px-2 py-0.5 text-destructive line-through **:text-destructive",
  modified: ""
} as const
const GUTTER_TONES = {
  changed: ["bg-foreground/45", "bg-foreground/80"],
  removed: ["bg-destructive/65", "bg-destructive"]
} as const
const CHANGE_LABELS = {
  added: m.tickets_history_line_added,
  removed: m.tickets_history_line_removed,
  modified: m.tickets_history_line_changed
} as const
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const

export function DiffDocument({
  diff,
  activeHunk,
  fromReferences = "",
  toReferences = ""
}: Readonly<{
  diff: DescriptionDiff
  activeHunk: number
  fromReferences?: string
  toReferences?: string
}>) {
  const id = useId()
  return (
    <div className="prose-md">
      {diff.sections.map((section) =>
        section.blockType === null ? (
          <Runs
            key={section.key}
            id={`${id}-${section.key}`}
            runs={section.runs}
            activeHunk={activeHunk}
            fromReferences={fromReferences}
            toReferences={toReferences}
          />
        ) : (
          <BlockSection
            key={section.key}
            id={`${id}-${section.key}`}
            section={section}
            blockType={section.blockType}
            activeHunk={activeHunk}
            fromReferences={fromReferences}
            toReferences={toReferences}
          />
        )
      )}
    </div>
  )
}

function BlockSection({
  id,
  section,
  blockType,
  activeHunk,
  fromReferences,
  toReferences
}: Readonly<{
  id: string
  section: DiffSection
  blockType: string
  activeHunk: number
  fromReferences: string
  toReferences: string
}>) {
  return (
    <BlockFrame blockType={blockType}>
      <Runs
        id={id}
        runs={section.runs}
        activeHunk={activeHunk}
        fromReferences={fromReferences}
        toReferences={toReferences}
      />
    </BlockFrame>
  )
}

function Runs({
  id,
  runs,
  activeHunk,
  fromReferences,
  toReferences
}: Readonly<{
  id: string
  runs: ReadonlyArray<DiffRun>
  activeHunk: number
  fromReferences: string
  toReferences: string
}>) {
  return runs.map((run) =>
    run.kind === "same" ? (
      <MarkdownSegment
        key={`same-${run.units[0]?.line}`}
        text={sameRunMarkdown(run.units)}
        morphId={`${id}-${run.units[0]?.line}`}
        references={toReferences}
      />
    ) : (
      <div
        key={`hunk-${run.index}`}
        data-change-hunk={run.index}
        className="relative flex flex-col gap-1.5 [&_.task-list-item]:my-0"
      >
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0.5 -left-3 w-0.5 rounded-full transition-colors duration-150",
            GUTTER_TONES[run.tone][run.index === activeHunk ? 1 : 0]
          )}
        />
        {run.changes.map((change) => {
          const key = `${change.change}-${change.unit.line}`
          return (
            <ChangeRow
              key={key}
              id={`${id}-${key}`}
              change={change}
              references={
                change.change === "removed" ? fromReferences : toReferences
              }
            />
          )
        })}
      </div>
    )
  )
}

const listDepthOf = (unit: DiffUnit) =>
  unit.kind === "task" || unit.kind === "bullet" || unit.kind === "ordered"
    ? unit.depth
    : 0

function ChangeRow({
  id,
  change,
  references
}: Readonly<{ id: string; change: UnitChange; references: string }>) {
  const label = (
    <span className="sr-only">{CHANGE_LABELS[change.change]()} </span>
  )
  if (
    change.change !== "modified" ||
    change.unit.kind === "code" ||
    change.unit.kind === "table"
  ) {
    const depth = listDepthOf(change.unit)
    return (
      <div className={ROW_TONES[change.change]}>
        {label}
        <div
          style={
            depth > 0 ? { marginInlineStart: `${depth * 1.4}em` } : undefined
          }
        >
          <MarkdownSegment
            text={
              depth > 0 ? change.unit.source.trimStart() : change.unit.source
            }
            morphId={id}
            references={references}
          />
        </div>
      </div>
    )
  }
  const checkedChanged =
    change.from.kind === "task" &&
    change.unit.kind === "task" &&
    change.from.checked !== change.unit.checked
  const structureOnly = change.parts.every((part) => part.kind === "same")
  return (
    <div
      className={
        checkedChanged || structureOnly ? ROW_TONES.added : ROW_TONES.modified
      }
    >
      <UnitBody unit={change.unit}>
        {label}
        <InlineParts parts={change.parts} />
      </UnitBody>
    </div>
  )
}

const SAFE_HREF = /^(?:https?:|mailto:|\/|#)/iu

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

const spanLength = (span: InlineSpan) =>
  span.kind === "break"
    ? 1
    : span.kind === "mention"
      ? span.id.length + span.label.length
      : span.text.length

function InlineParts({
  parts
}: Readonly<{ parts: ReadonlyArray<InlinePart> }>) {
  let offset = 0
  return parts.map((part) => {
    const key = `${part.kind}-${part.span.kind}-${offset}`
    offset += spanLength(part.span) + 1
    if (part.span.kind === "break")
      return part.kind === "removed" ? null : <br key={key} />
    if (part.kind === "same")
      return (
        <Fragment key={key}>
          <SpanContent span={part.span} />
        </Fragment>
      )
    if (part.span.kind === "text" && part.span.text.trim() === "")
      return (
        <Fragment key={key}>
          {part.kind === "added" ? part.span.text : ""}
        </Fragment>
      )
    return part.kind === "added" ? (
      <ins key={key} className={ADDED_WORDS}>
        <span className="sr-only">{m.tickets_history_line_added()} </span>
        <SpanContent span={part.span} />
      </ins>
    ) : (
      <del key={key} className={REMOVED_WORDS}>
        <span className="sr-only">{m.tickets_history_line_removed()} </span>
        <SpanContent span={part.span} />
      </del>
    )
  })
}

function TaskItem({
  depth,
  checked,
  children
}: Readonly<{ depth: number; checked: boolean; children: ReactNode }>) {
  const labelId = useId()
  return (
    <ul
      className="contains-task-list"
      style={depth > 0 ? { marginInlineStart: `${depth * 1.4}em` } : undefined}
    >
      <li className="task-list-item">
        <Checkbox
          checked={checked}
          readOnly
          tabIndex={-1}
          aria-labelledby={labelId}
        />
        <span id={labelId} className="break-words">
          {children}
        </span>
      </li>
    </ul>
  )
}

function UnitBody({
  unit,
  children
}: Readonly<{
  unit: Exclude<DiffUnit, Readonly<{ kind: "code" | "table" }>>
  children: ReactNode
}>) {
  switch (unit.kind) {
    case "heading": {
      const Heading = HEADINGS[unit.level - 1] ?? "h6"
      return <Heading>{children}</Heading>
    }
    case "quote":
      return (
        <blockquote>
          <p>{children}</p>
        </blockquote>
      )
    case "paragraph":
      return <p className="break-words">{children}</p>
    case "task":
      return (
        <TaskItem depth={unit.depth} checked={unit.checked}>
          {children}
        </TaskItem>
      )
    case "bullet":
      return (
        <ul
          style={
            unit.depth > 0
              ? { marginInlineStart: `${unit.depth * 1.4}em` }
              : undefined
          }
        >
          <li className="break-words">{children}</li>
        </ul>
      )
    default:
      return (
        <div
          className="flex items-baseline gap-2"
          style={
            unit.depth > 0
              ? { marginInlineStart: `${unit.depth * 1.4}em` }
              : undefined
          }
        >
          <span
            aria-hidden
            className="shrink-0 text-muted-foreground tabular-nums"
          >
            {unit.marker}
          </span>
          <span className="min-w-0 break-words">{children}</span>
        </div>
      )
  }
}
