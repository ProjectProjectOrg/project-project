import { Checkbox } from "@pp/ui/checkbox"
import { MarkdownSegment } from "@pp/ui/editor/markdown"
import { cn } from "@pp/ui/lib/utils"
import { useId, type CSSProperties, type ReactNode } from "react"

import type { ListItem } from "@/features/tickets/lib/descriptionDiff"

import { ChangeLabel, GutterBar, InlineParts } from "./InlineDiff"

const INDENT_EM = { task: 1.75, bullet: 1.4, ordered: 1.4 } as const
const ITEM_GAP = { task: "0.3em", bullet: "4px", ordered: "4px" } as const
const HAS_IMAGE = /!\[[^\]]*\]\(/u

const sameHunk = (a: ListItem | undefined, b: ListItem | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.hunk !== null &&
  a.hunk.index === b.hunk?.index

export function DiffList({
  id,
  ordered,
  items,
  activeHunk,
  fromReferences,
  toReferences
}: Readonly<{
  id: string
  ordered: boolean
  items: ReadonlyArray<ListItem>
  activeHunk: number | null
  fromReferences: string
  toReferences: string
}>) {
  const rows = items.map((item, index) => (
    <Item
      key={`${item.change}-${item.unit.line}`}
      morphId={`${id}-${item.change}-${item.unit.line}`}
      item={item}
      joined={sameHunk(items[index - 1], item)}
      joinBelow={sameHunk(item, items[index + 1])}
      activeHunk={activeHunk}
      fromReferences={fromReferences}
      toReferences={toReferences}
    />
  ))
  if (ordered) return <ol>{rows}</ol>
  return (
    <ul
      className={cn(
        items.some((item) => item.unit.kind === "task") && "contains-task-list"
      )}
    >
      {rows}
    </ul>
  )
}

function Item({
  morphId,
  item,
  joined,
  joinBelow,
  activeHunk,
  fromReferences,
  toReferences
}: Readonly<{
  morphId: string
  item: ListItem
  joined: boolean
  joinBelow: boolean
  activeHunk: number | null
  fromReferences: string
  toReferences: string
}>) {
  const labelId = useId()
  const { unit } = item
  const indent = unit.depth * INDENT_EM[unit.kind]
  const style: CSSProperties = { marginInlineStart: `${indent}em` }
  if (unit.kind === "ordered") {
    style.counterSet = `ol-counter ${unit.ordinal}`
    style.counterIncrement = "none"
  }
  if (unit.kind === "bullet" && unit.depth > 0) style.listStyleType = "circle"
  const hasImage = HAS_IMAGE.test(unit.text)
  const text: ReactNode = hasImage ? (
    <>
      {item.change !== "same" && <ChangeLabel change={item.change} />}
      <div className={cn(item.change === "removed" && "opacity-55")}>
        <MarkdownSegment
          text={unit.text}
          morphId={morphId}
          references={item.change === "removed" ? fromReferences : toReferences}
        />
      </div>
    </>
  ) : (
    <>
      {item.change !== "same" && <ChangeLabel change={item.change} />}
      <InlineParts parts={item.parts} />
    </>
  )
  return (
    <li
      data-change-hunk={
        item.hunk !== null && !joined ? item.hunk.index : undefined
      }
      className={cn(
        "relative break-words",
        unit.kind === "task" && "task-list-item",
        item.checkChanged &&
          "[&>[data-slot=checkbox]]:ring-3 [&>[data-slot=checkbox]]:ring-foreground/15"
      )}
      style={style}
    >
      {item.hunk !== null && (
        <GutterBar
          tone={item.hunk.tone}
          active={item.hunk.index === activeHunk}
          joinAbove={joined ? ITEM_GAP[unit.kind] : undefined}
          joinBelow={joinBelow}
          left={
            unit.kind === "bullet"
              ? `calc(-1.4em - ${indent}em - 0.75rem)`
              : `calc(-${indent}em - 0.75rem)`
          }
        />
      )}
      {unit.kind === "task" ? (
        <>
          <Checkbox
            checked={unit.checked}
            readOnly
            tabIndex={-1}
            aria-labelledby={labelId}
          />
          <span id={labelId}>{text}</span>
        </>
      ) : (
        text
      )}
    </li>
  )
}
