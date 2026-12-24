import { Logo } from "@pp/ui/logo"
import type { ReactNode } from "react"

export function Frame({
  label,
  actions,
  children
}: Readonly<{
  label?: ReactNode
  actions?: ReactNode
  children: ReactNode
}>) {
  return (
    <article className="flex max-h-(--card-max-height) flex-col rounded-lg border border-border bg-background p-1 text-foreground">
      <header className="flex min-h-9 shrink-0 items-center gap-2 pr-1 pl-2.5 text-caption">
        <Logo className="size-4 shrink-0" />
        <span className="font-semibold">ProjectProject</span>
        <span className="text-muted-foreground tabular-nums">{label}</span>
        <span className="ml-auto flex items-center gap-1">{actions}</span>
      </header>
      <div className="flex min-h-0 flex-col overflow-hidden rounded-sm border border-border bg-card">
        <div className="scroll-fade min-h-0 space-y-2.5 overflow-y-auto p-3 ![--scroll-fade-size:24px]">
          {children}
        </div>
      </div>
    </article>
  )
}

export function CardSkeleton() {
  return (
    <Frame>
      <div className="space-y-2">
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-3 w-1/2 rounded bg-muted" />
      </div>
    </Frame>
  )
}
