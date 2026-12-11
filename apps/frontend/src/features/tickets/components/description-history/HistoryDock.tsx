import { Button } from "@pp/ui/button"
import { ConfirmButton } from "@pp/ui/confirm-button"
import { ChevronDown, ChevronUp, RotateCcw } from "@pp/ui/icons"
import { spring } from "@pp/ui/lib/springs"
import { cn } from "@pp/ui/lib/utils"
import { Switch } from "@pp/ui/switch"
import { TextSwap } from "@pp/ui/text-swap"
import type * as Exit from "effect/Exit"
import {
  AnimatePresence,
  LayoutGroup,
  m as motion,
  useReducedMotion
} from "motion/react"

import { describeCause } from "@/lib/errorMessage"
import { m } from "@/paraglide/messages"

export type DockStepper = Readonly<{
  active: number
  count: number
  onStep: (by: 1 | -1) => void
}>

export type DockRestore =
  | Readonly<{ enabled: false }>
  | Readonly<{
      enabled: true
      onRestore: () => Promise<Exit.Exit<unknown, unknown>>
    }>

export function HistoryDock({
  versionKey,
  highlight,
  highlightDisabled,
  onHighlight,
  stepper,
  restore
}: Readonly<{
  versionKey: string
  highlight: boolean
  highlightDisabled: boolean
  onHighlight: (highlight: boolean) => void
  stepper: DockStepper | null
  restore: DockRestore | null
}>) {
  const reduceMotion = useReducedMotion() ?? false
  const transition = reduceMotion ? { duration: 0 } : spring.moderate
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-3 sm:px-4">
      <LayoutGroup>
        <motion.div
          layout
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
          className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 rounded-2xl border border-border/80 surface-(--tooltip) px-2.5 py-1.5 shadow-(--tooltip-edge) sm:flex-nowrap sm:rounded-full"
        >
          <motion.label
            layout="position"
            transition={transition}
            className={cn(
              "flex cursor-pointer items-center gap-2 pl-1 text-caption whitespace-nowrap select-none",
              highlightDisabled && "cursor-default text-muted-foreground"
            )}
          >
            <Switch
              checked={highlight && !highlightDisabled}
              disabled={highlightDisabled}
              onCheckedChange={onHighlight}
            />
            {m.tickets_history_highlight()}
          </motion.label>
          <AnimatePresence mode="popLayout" initial={false}>
            {stepper !== null && stepper.count > 0 && (
              <motion.div
                key="stepper"
                layout
                initial={{ opacity: 0, width: 0 }}
                animate={{ opacity: 1, width: "auto" }}
                exit={{ opacity: 0, width: 0 }}
                transition={transition}
                className="flex items-center gap-1 overflow-hidden"
              >
                <span
                  aria-hidden
                  className="mr-1.5 h-4 w-px shrink-0 bg-border"
                />
                <TextSwap
                  speed="fast"
                  className="text-caption whitespace-nowrap text-muted-foreground tabular-nums"
                >
                  {m.tickets_history_change_counter({
                    current: stepper.active + 1,
                    total: stepper.count
                  })}
                </TextSwap>
                <Button
                  type="button"
                  variant="ghost"
                  size="square-7"
                  aria-label={m.tickets_history_previous_change()}
                  title={m.tickets_history_previous_change()}
                  onClick={() => stepper.onStep(-1)}
                >
                  <ChevronUp className="size-4" strokeWidth={1.75} />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="square-7"
                  aria-label={m.tickets_history_next_change()}
                  title={m.tickets_history_next_change()}
                  onClick={() => stepper.onStep(1)}
                >
                  <ChevronDown className="size-4" strokeWidth={1.75} />
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
          {restore !== null && (
            <>
              <span
                aria-hidden
                className="hidden h-4 w-px shrink-0 bg-border sm:block"
              />
              <motion.div layout="position" transition={transition}>
                <RestoreButton key={versionKey} restore={restore} />
              </motion.div>
            </>
          )}
        </motion.div>
      </LayoutGroup>
    </div>
  )
}

function RestoreButton({ restore }: Readonly<{ restore: DockRestore }>) {
  return (
    <ConfirmButton.Root flow>
      <ConfirmButton.Trigger
        type="button"
        variant="secondary"
        size="sm"
        leadingIcon={RotateCcw}
        disabled={!restore.enabled}
      >
        {m.tickets_history_restore()}
      </ConfirmButton.Trigger>
      {restore.enabled && (
        <ConfirmButton.Confirm className="flex-wrap justify-center sm:flex-nowrap sm:whitespace-nowrap">
          <ConfirmButton.Action
            tone="neutral"
            prompt={m.tickets_history_restore_prompt()}
            label={m.tickets_history_restore_confirm()}
            busyLabel={m.tickets_history_restoring()}
            cancelLabel={m.common_cancel_button()}
            describeError={describeCause}
            onConfirm={restore.onRestore}
          />
        </ConfirmButton.Confirm>
      )}
    </ConfirmButton.Root>
  )
}
