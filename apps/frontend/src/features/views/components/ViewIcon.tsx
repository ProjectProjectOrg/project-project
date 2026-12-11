import type { ViewDefinition, ViewLayout } from "@pp/shared"
import { BlockIconGlyph } from "@pp/ui/editor/blocks/block-icon-glyph"
import { Columns3, Rows3, type IconType } from "@pp/ui/icons"
import { cn } from "@pp/ui/lib/utils"

const LAYOUT_ICONS = {
  list: Rows3,
  board: Columns3
} satisfies Record<ViewLayout, IconType>

export function ViewIcon({
  icon,
  color,
  layout,
  className
}: Readonly<
  Pick<ViewDefinition, "icon" | "color"> & {
    layout: ViewLayout
    className?: string
  }
>) {
  if (icon !== null)
    return <BlockIconGlyph icon={icon} color={color} className={className} />
  const Icon = LAYOUT_ICONS[layout]
  return (
    <Icon
      aria-hidden
      strokeWidth={1.75}
      className={cn("size-4 shrink-0", className)}
      style={color === null ? undefined : { color }}
    />
  )
}
