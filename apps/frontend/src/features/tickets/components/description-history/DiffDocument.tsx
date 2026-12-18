import type { TicketTarget } from "@pp/editor-schema/figma/figma-node"
import { BlockFrame } from "@pp/ui/editor/blocks/block-frame"
import { MarkdownSegment } from "@pp/ui/editor/markdown"
import { FigmaTargetContext } from "@pp/ui/editor/markdown-figma"
import { cn } from "@pp/ui/lib/utils"
import { Fragment, useId, type ReactNode } from "react"

import type {
  DescriptionDiff,
  DiffElement,
  LineGroup
} from "@/features/tickets/lib/descriptionDiff"
import type { DiffLine } from "@/features/tickets/lib/descriptionPieces"

import { DiffList } from "./DiffList"
import { ChangeLabel, GutterBar, InlineParts } from "./InlineDiff"

type Whole = Extract<DiffElement, { kind: "unit" | "opaque" }>

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const

const isWhole = (element: DiffElement | undefined): element is Whole =>
  element?.kind === "unit" || element?.kind === "opaque"

const sameRun = (a: DiffElement | undefined, b: DiffElement | undefined) =>
  isWhole(a) && isWhole(b) && a.hunk.index === b.hunk.index

const gapAbove = (previous: Whole, element: Whole, inBlock: boolean) => {
  if (inBlock) return "12px"
  if (
    (element.kind === "opaque" && element.unit.kind === "rule") ||
    (previous.kind === "opaque" && previous.unit.kind === "rule")
  )
    return "24px"
  if (element.kind === "unit" && element.unit.kind === "heading")
    return element.unit.level <= 2 ? "24px" : "20px"
  return previous.kind === "unit" && previous.unit.kind === "heading"
    ? "8px"
    : "12px"
}

export function DiffDocument({
  diff,
  activeHunk,
  target,
  fromReferences,
  toReferences
}: Readonly<{
  diff: DescriptionDiff
  activeHunk: number | null
  target: TicketTarget
  fromReferences: string
  toReferences: string
}>) {
  const id = useId()
  return (
    <FigmaTargetContext value={target}>
      <div className="prose-md">
        {diff.sections.map((section) => {
          const elements = (
            <Elements
              id={`${id}-${section.key}`}
              elements={section.elements}
              inBlock={section.blockType !== null}
              activeHunk={activeHunk}
              fromReferences={fromReferences}
              toReferences={toReferences}
            />
          )
          return section.blockType === null ? (
            <Fragment key={section.key}>{elements}</Fragment>
          ) : (
            <BlockFrame key={section.key} blockType={section.blockType}>
              {elements}
            </BlockFrame>
          )
        })}
      </div>
    </FigmaTargetContext>
  )
}

function Elements({
  id,
  elements,
  inBlock,
  activeHunk,
  fromReferences,
  toReferences
}: Readonly<{
  id: string
  elements: ReadonlyArray<DiffElement>
  inBlock: boolean
  activeHunk: number | null
  fromReferences: string
  toReferences: string
}>) {
  return elements.map((element, index) => {
    const morphId = `${id}-${element.key}`
    switch (element.kind) {
      case "same":
        return (
          <MarkdownSegment
            key={element.key}
            text={element.markdown}
            morphId={morphId}
            references={toReferences}
          />
        )
      case "lines":
        return (
          <ChangedLines
            key={element.key}
            groups={element.groups}
            activeHunk={activeHunk}
          />
        )
      case "list":
        return (
          <DiffList
            key={element.key}
            id={morphId}
            ordered={element.ordered}
            items={element.items}
            activeHunk={activeHunk}
            fromReferences={fromReferences}
            toReferences={toReferences}
          />
        )
      default: {
        const previous = elements[index - 1]
        const joined = sameRun(previous, element) && isWhole(previous)
        const bar = (
          <GutterBar
            tone={element.hunk.tone}
            active={element.hunk.index === activeHunk}
            joinAbove={
              joined ? gapAbove(previous, element, inBlock) : undefined
            }
            joinBelow={sameRun(element, elements[index + 1])}
          />
        )
        const hunkAttr = joined ? undefined : element.hunk.index
        return element.kind === "unit" ? (
          <ChangedUnit
            key={element.key}
            element={element}
            bar={bar}
            hunk={hunkAttr}
          />
        ) : (
          <div
            key={element.key}
            data-change-hunk={hunkAttr}
            className={cn(
              "relative rounded-2xl outline-2 outline-offset-2",
              element.change === "added"
                ? "outline-foreground/11"
                : "outline-destructive/25"
            )}
          >
            {bar}
            <ChangeLabel change={element.change} />
            <div className={cn(element.change === "removed" && "opacity-55")}>
              <MarkdownSegment
                text={element.unit.markdown}
                morphId={morphId}
                references={
                  element.change === "removed" ? fromReferences : toReferences
                }
              />
            </div>
          </div>
        )
      }
    }
  })
}

function ChangedUnit({
  element,
  bar,
  hunk
}: Readonly<{
  element: Extract<DiffElement, { kind: "unit" }>
  bar: ReactNode
  hunk: number | undefined
}>) {
  const content = (
    <>
      {bar}
      <ChangeLabel change={element.change} />
      <InlineParts parts={element.parts} />
    </>
  )
  const { unit } = element
  if (unit.kind === "heading") {
    const Heading = HEADINGS[unit.level - 1] ?? "h6"
    return (
      <Heading data-change-hunk={hunk} className="relative">
        {content}
      </Heading>
    )
  }
  if (unit.kind === "quote")
    return (
      <blockquote data-change-hunk={hunk} className="relative">
        <p className="break-words">{content}</p>
      </blockquote>
    )
  return (
    <p data-change-hunk={hunk} className="relative break-words">
      {content}
    </p>
  )
}

function GapRows({ count }: Readonly<{ count: number }>) {
  return count === 0 ? null : (
    <span aria-hidden className="block" style={{ height: `${count}lh` }} />
  )
}

function LineRows({
  lines,
  skipFirstGap = false
}: Readonly<{ lines: ReadonlyArray<DiffLine>; skipFirstGap?: boolean }>) {
  let row = 0
  return lines.map((line) => {
    row += 1
    return (
      <Fragment key={`line-${row}`}>
        <GapRows count={row === 1 && skipFirstGap ? 0 : line.gap} />
        <span className="block">
          <InlineParts parts={line.parts} />
        </span>
      </Fragment>
    )
  })
}

const keyedGroups = (groups: ReadonlyArray<LineGroup>) =>
  groups.map((group, index) => ({
    group,
    key:
      group.hunk === null
        ? `same-after-${groups[index - 1]?.hunk?.index ?? "start"}`
        : `hunk-${group.hunk.index}`
  }))

function ChangedLines({
  groups,
  activeHunk
}: Readonly<{ groups: ReadonlyArray<LineGroup>; activeHunk: number | null }>) {
  return (
    <p className="break-words">
      {keyedGroups(groups).map(({ group, key }) => {
        if (group.hunk === null)
          return <LineRows key={key} lines={group.lines} />
        return (
          <Fragment key={key}>
            <GapRows count={group.lines[0]?.gap ?? 0} />
            <span
              data-change-hunk={group.hunk.index}
              className="relative block"
            >
              <GutterBar
                tone={group.hunk.tone}
                active={group.hunk.index === activeHunk}
              />
              <LineRows lines={group.lines} skipFirstGap />
            </span>
          </Fragment>
        )
      })}
    </p>
  )
}
