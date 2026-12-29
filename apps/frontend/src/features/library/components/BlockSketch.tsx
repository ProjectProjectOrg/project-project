import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { cn } from "@pp/ui/lib/utils"
import { MarqueeIfOverflow } from "@pp/ui/marquee-if-overflow"
import { cva, type VariantProps } from "class-variance-authority"

import type { SketchBlock, SketchLine } from "../lib/blockSketchModel"

const BAR_WIDTHS = ["w-[82%]", "w-[58%]", "w-[70%]", "w-[46%]"] as const

function SketchMarker({ line }: Readonly<{ line: SketchLine }>) {
  if (line === "bullet")
    return <span className="size-1 shrink-0 rounded-full bg-current" />
  if (line === "number")
    // oxlint-disable-next-line shadcn/no-arbitrary-values -- a 4px drawing of a list number, not UI
    return <span className="h-1 w-1.5 shrink-0 rounded-[1px] bg-current" />
  if (line === "task")
    return <span className="size-2 shrink-0 rounded-xs border border-current" />
  return null
}

function SketchRow({
  line,
  index
}: Readonly<{ line: SketchLine; index: number }>) {
  return (
    <span className="flex h-2 items-center gap-1.5 text-muted-foreground">
      <SketchMarker line={line} />
      <span
        className={cn(
          "h-1 rounded-full",
          line === "heading"
            ? "w-[36%] bg-muted-foreground/45"
            : cn(
                BAR_WIDTHS[index % BAR_WIDTHS.length],
                "bg-muted-foreground/25"
              )
        )}
      />
    </span>
  )
}

const sketchVariants = cva(
  "flex flex-col overflow-hidden [mask-image:linear-gradient(to_bottom,black_72%,transparent)]",
  {
    variants: {
      frame: {
        sheet:
          "gap-2 rounded-md bg-muted/70 px-2.5 py-2 transition-colors group-hover/reveal:bg-muted dark:bg-background/60 dark:group-hover/reveal:surface-background",
        bare: "gap-2"
      },
      height: {
        tall: "h-28",
        short: "h-16",
        auto: ""
      }
    },
    defaultVariants: { frame: "sheet", height: "auto" }
  }
)

export function BlockSketch({
  blocks,
  names = true,
  frame,
  height,
  className
}: Readonly<
  {
    blocks: ReadonlyArray<SketchBlock>
    names?: boolean
    className?: string
  } & VariantProps<typeof sketchVariants>
>) {
  return (
    <div
      aria-hidden
      data-block-sketch
      className={cn(sketchVariants({ frame, height }), className)}
    >
      {blocks.map((block) => (
        <div key={block.key} className="flex flex-col gap-1">
          {names ? (
            <span className="flex items-center gap-1.5 text-micro leading-4 text-muted-foreground">
              <BlockIconGlyph
                icon={block.icon}
                color={block.color}
                className="size-3"
              />
              <span className="truncate">{block.name}</span>
            </span>
          ) : null}
          <span className={cn("flex flex-col gap-1", names && "pl-4.5")}>
            {block.lines.map((line, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- a sketch's lines have no identity of their own and never reorder
              <SketchRow key={index} line={line} index={index} />
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

export function BlockStrip({
  blocks,
  className
}: Readonly<{ blocks: ReadonlyArray<SketchBlock>; className?: string }>) {
  return (
    <MarqueeIfOverflow
      variant="strip"
      className={cn("text-caption text-muted-foreground", className)}
    >
      {blocks.map((block) => (
        <span key={block.key} className="flex shrink-0 items-center gap-1">
          <BlockIconGlyph
            icon={block.icon}
            color={block.color}
            className="size-3"
          />
          {block.name}
        </span>
      ))}
    </MarqueeIfOverflow>
  )
}
