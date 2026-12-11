import { Checkbox } from "@pp/ui/checkbox"
import { cn } from "@pp/ui/lib/utils"
import { useId, type CSSProperties, type ReactNode } from "react"

import type { ListItem } from "@/features/tickets/lib/descriptionDiff"

import { ChangeLabel, GutterBar, InlineParts } from "./InlineDiff"

const INDENT_EM = { task: 1.75, bullet: 1.4, ordered: 1.4 } as const
const ITEM_GAP = { task: "0.3em", bullet: "4px", ordered: "4px" } as const

const sameHunk = (a: ListItem | undefined, b: ListItem | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.hunk !== null &&
  a.hunk.index === b.hunk?.index

export function DiffList({
  ordered,
  items,
  activeHunk
}: Readonly<{
  ordered: boolean
  items: ReadonlyArray<ListItem>
  activeHunk: number | null
}>) {
  const rows = items.map((item, index) => (
    <Item
      key={`${item.change}-${item.unit.line}`}
      item={item}
      joined={sameHunk(items[index - 1], item)}
      joinBelow={sameHunk(item, items[index + 1])}
      activeHunk={activeHunk}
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
  item,
  joined,
  joinBelow,
  activeHunk
}: Readonly<{
  item: ListItem
  joined: boolean
  joinBelow: boolean
  activeHunk: number | null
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
  const text: ReactNode = (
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
