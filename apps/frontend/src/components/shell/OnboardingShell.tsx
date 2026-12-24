import { DitherBackdrop } from "@pp/ui/button-dither"
import type { IconType } from "@pp/ui/icons"
import type { ReactNode } from "react"

export function OnboardingGateStatus({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center text-body text-muted-foreground">
      {children}
    </main>
  )
}

export function OnboardingShell({
  icon: Icon,
  children
}: {
  icon: IconType
  children: ReactNode
}) {
  return (
    <div className="mx-auto box-content flex min-h-[calc(100vh-8rem)] max-w-xl flex-col justify-center gap-6 px-(--page-gutter) py-6">
      <div className="relative h-28 overflow-hidden rounded-2xl border border-border surface-background">
        <DitherBackdrop
          from="var(--background)"
          to="var(--muted-foreground)"
          direction="tr"
          stops={[0.16, 0.92]}
          matrix="8x8"
          pixelSize={4}
        />
        <div className="absolute bottom-4 left-4 flex size-11 items-center justify-center rounded-xl surface-background shadow-sm ring-1 ring-border">
          <Icon className="size-5 text-foreground" strokeWidth={1.75} />
        </div>
      </div>
      {children}
    </div>
  )
}
