import type { ComponentProps, ReactNode } from "react"

import { cn } from "../lib/utils"
import { Button } from "./button"
import { ChevronDown } from "./icons"

export type ModelTriggerProps = Omit<
  ComponentProps<typeof Button>,
  "children" | "size" | "variant"
> &
  Readonly<{
    logo: ReactNode
    name: string
    detail?: string | null
    effort?: string | null
    size?: "field" | "chip"
  }>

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
