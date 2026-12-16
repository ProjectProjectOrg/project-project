import { m as motion } from "motion/react"
import type { ReactElement, ReactNode } from "react"

import { Button } from "../components/button"
import { transitions } from "../lib/springs"

const OVERLAY_REVEAL =
  "invisible opacity-0 transition-opacity group-focus-within/editing:visible hitbox-hover:opacity-100 group-focus-within/hitbox:opacity-100"

export function NodeOverlayAction({
  morphId,
  layoutDependency,
  slot,
  label,
  variant,
  onClick,
  render,
  children
}: Readonly<{
  morphId?: string
  // Moves only when this changes, so it isn't measured on every render.
  layoutDependency?: unknown
  slot: string
  label: string
  variant: "overlay" | "overlay-destructive"
  onClick?: () => void
  render?: ReactElement
  children: ReactNode
}>) {
  const button = (
    <Button
      variant="overlay"
      tone={variant === "overlay-destructive" ? "destructive" : undefined}
      size="icon-sm"
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={OVERLAY_REVEAL}
      render={render}
    >
      {children}
    </Button>
  )
  if (morphId === undefined) return <span className={slot}>{button}</span>
  return (
    <motion.span
      layoutId={morphId}
      layout="position"
      layoutDependency={layoutDependency}
      transition={transitions.morph}
      className={slot}
    >
      {button}
    </motion.span>
  )
}
