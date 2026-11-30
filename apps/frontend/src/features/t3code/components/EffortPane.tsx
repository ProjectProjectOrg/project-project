import type { T3CodeCapabilities } from "@pp/shared"
import { CommandMenuCheck, useHighlightedItem } from "@pp/ui/command-menu"
import { cn } from "@pp/ui/lib/utils"
import { MenuHighlight } from "@pp/ui/menu-highlight"
import { menuItemClass, menuItemDetailClass } from "@pp/ui/menu-styles"
import { useId, useState, type KeyboardEvent, type Ref } from "react"

import {
  DEFAULT_MODEL_ROW,
  effortOption,
  selectionFor
} from "@/features/t3code/lib/launchOptions"
import { m } from "@/paraglide/messages"

const EFFORT_LABELS = new Map<string, () => string>([
  ["none", m.t3code_effort_none],
  ["minimal", m.t3code_effort_minimal],
  ["low", m.t3code_effort_low],
  ["medium", m.t3code_effort_medium],
  ["high", m.t3code_effort_high],
  ["xhigh", m.t3code_effort_xhigh],
  ["max", m.t3code_effort_max],
  ["ultra", m.t3code_effort_ultra],
  ["ultrathink", m.t3code_effort_ultrathink]
])

const STEPS = new Map<string, 1 | -1>([
  ["ArrowDown", 1],
  ["ArrowUp", -1]
])

/** An effort as people say it; one T3 Code adds later reads as sent. */
export const effortLabel = (value: string) =>
  EFFORT_LABELS.get(value)?.() ?? value

/** The effort to focus when entering the pane: the chosen one. */
export const focusEffort = (pane: HTMLElement | null) => {
  const row =
    pane?.querySelector<HTMLElement>("[role=option][aria-selected=true]") ??
    pane?.querySelector<HTMLElement>("[role=option]")
  if (!row?.checkVisibility()) return false
  row.focus()
  return true
}

/**
 * Beside the model list: the highlighted model, and its effort to start
 * with, like a submenu. → from the search moves focus here and ↑ and ↓
 * move through the efforts; nothing changes until ↵ (or a click) picks
 * the model with one, and ← goes back as it was. Hidden when the menu is
 * too narrow; → and ← then step the effort from the search.
 */
export function EffortPane({
  ref,
  capabilities,
  effortFor,
  onPick,
  onBack,
  onFocusChange
}: Readonly<{
  ref: Ref<HTMLElement>
  capabilities: T3CodeCapabilities
  effortFor: (key: string) => string | null
  onPick: (key: string, effort: string) => void
  onBack: () => void
  onFocusChange: (inside: boolean) => void
}>) {
  const highlighted = useHighlightedItem()
  // The row under the pointer or the keyboard, marked like a menu row so
  // the menu's highlight glides to it and its text lights up.
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const labelId = useId()
  if (highlighted === undefined) {
    return <aside ref={ref} className="hidden w-56 shrink-0 @lg:block" />
  }
  const key = highlighted.value
  const selection = selectionFor(capabilities, key)
  const option =
    selection === null ? null : effortOption(capabilities, selection)
  const chosen = effortFor(key)
  const lit = hovered ?? focused

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (option === null) return
    const step = STEPS.get(event.key)
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      onBack()
      return
    }
    if (step === undefined) return
    event.preventDefault()
    const values = option.values
    const from = focused ?? chosen
    const at = from === null ? -1 : values.indexOf(from)
    const next =
      values[Math.min(Math.max(at + step, 0), values.length - 1)] ?? null
    if (next === null) return
    // The keyboard takes over from the pointer, as in a menu.
    setHovered(null)
    event.currentTarget
      .querySelector<HTMLElement>(`[data-effort="${next}"]`)
      ?.focus()
  }

  return (
    <aside
      ref={ref}
      className="hidden min-h-0 w-56 shrink-0 flex-col overflow-y-auto overscroll-contain border-l border-border/60 p-1.5 @lg:flex"
    >
      {/* The model's name and provider are on its row and tab already;
          the pane only says what's left to choose. */}
      {option === null ? (
        <p className="px-2 py-1.5 text-caption text-muted-foreground">
          {key === DEFAULT_MODEL_ROW
            ? m.t3code_model_default_hint()
            : m.t3code_model_no_effort()}
        </p>
      ) : (
        <div className="flex flex-col">
          <span
            id={labelId}
            className="flex h-7 items-center px-2 text-caption text-(--prose-quiet)"
          >
            {m.t3code_launch_effort_label()}
          </span>
          <div
            role="listbox"
            tabIndex={-1}
            aria-labelledby={labelId}
            className="relative flex flex-col"
            onKeyDown={onKeyDown}
            onPointerLeave={() => setHovered(null)}
            onFocus={() => onFocusChange(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                onFocusChange(false)
            }}
          >
            <MenuHighlight />
            {option.values.map((value) => (
              <button
                key={value}
                type="button"
                role="option"
                aria-selected={value === chosen}
                tabIndex={value === chosen ? 0 : -1}
                data-effort={value}
                data-selected={value === chosen || undefined}
                data-highlighted={value === lit || undefined}
                className={cn(menuItemClass, "w-full text-left")}
                onPointerEnter={() => setHovered(value)}
                onFocus={() => setFocused(value)}
                onBlur={() => setFocused(null)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(key, value)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {effortLabel(value)}
                </span>
                {value === option.default ? (
                  <span className={menuItemDetailClass}>
                    {m.t3code_effort_default()}
                  </span>
                ) : null}
                <CommandMenuCheck
                  checked={value === chosen}
                  label={m.t3code_model_current_effort()}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
}
