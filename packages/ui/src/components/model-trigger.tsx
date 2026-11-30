import type { ComponentProps, ReactNode } from "react"

import { cn } from "../lib/utils"
import { Button } from "./button"
import { ChevronDown } from "./icons"

export type ModelTriggerProps = Omit<
  ComponentProps<typeof Button>,
  "children" | "size" | "variant"
> &
  Readonly<{
    // The provider's logo (Claude, Codex, …), or the default's mark.
    logo: ReactNode
    // The model as people know it: "Claude Opus 5.5".
    name: string
    // The provider account, when there's more than one that offers it.
    detail?: string | null
    // The effort the model starts with, as a word: "Medium". Muted, after
    // the name, like a detail in a menu row.
    effort?: string | null
    // A settings field (with a chevron), or a composer tray chip.
    size?: "field" | "chip"
  }>

/**
 * The button that opens a model picker: the provider's logo, the model and
 * its effort. As a field on a settings row, or a chip in a composer's tray
 * next to the other fields.
 */
export function ModelTrigger({
  logo,
  name,
  detail = null,
  effort = null,
  size = "field",
  className,
  ...props
}: ModelTriggerProps) {
  const field = size === "field"
  // The account and the effort read as one muted detail: "Personal · Medium".
  const details = [detail, effort].filter((part) => part !== null)
  return (
    <Button
      type="button"
      variant={field ? "field" : "ghost"}
      tone="strong"
      size={field ? "lg" : "sm"}
      className={cn(
        "min-w-0 gap-1.5",
        field ? "max-w-80 justify-start" : "max-w-72",
        className
      )}
      {...props}
    >
      <span
        aria-hidden
        data-leading-icon
        className="inline-flex size-3.5 shrink-0 items-center justify-center [&>img]:size-full [&>svg]:size-full"
      >
        {logo}
      </span>
      <span className="truncate">{name}</span>
      {details.length === 0 ? null : (
        <span className="shrink-0 text-muted-foreground">
          {details.join(" · ")}
        </span>
      )}
      {field ? (
        <ChevronDown
          className="ml-auto size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      ) : null}
    </Button>
  )
}
