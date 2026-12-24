import type { ReactNode } from "react"

export function Frame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <article className="space-y-2.5 rounded-lg border border-border bg-card p-4 text-foreground">
      {children}
    </article>
  )
}

export function CardSkeleton() {
  return (
    <Frame>
      <div className="space-y-2">
        <div className="h-3 w-12 rounded bg-muted" />
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-3 w-1/2 rounded bg-muted" />
      </div>
    </Frame>
  )
}
