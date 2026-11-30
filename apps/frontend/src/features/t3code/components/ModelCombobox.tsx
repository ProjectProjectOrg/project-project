import type { T3CodeCapabilities, T3CodeModelSelection } from "@pp/shared"
import {
  CommandMenu,
  CommandMenuCheck,
  CommandMenuEmpty,
  CommandMenuFooter,
  CommandMenuFooterHint,
  CommandMenuInput,
  CommandMenuItem,
  CommandMenuList,
  CommandMenuTabs,
  useHighlightedItem
} from "@pp/ui/command-menu"
import { Star } from "@pp/ui/icons"
import { menuItemDetailClass } from "@pp/ui/menu-styles"
import { ModelTrigger } from "@pp/ui/model-trigger"
import { Popover, PopoverContent, PopoverTrigger } from "@pp/ui/popover"
import { useEffect, useRef, useState, type RefObject } from "react"

import {
  DEFAULT_MODEL_ROW,
  effortOption,
  modelGroups,
  modelKey,
  modelName,
  modelRows,
  modelTabs,
  selectionFor,
  stepTab
} from "@/features/t3code/lib/launchOptions"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

import { EffortPane, effortLabel, focusEffort } from "./EffortPane"
import { ProviderLogo } from "./ProviderLogo"

type Selection = T3CodeModelSelection | null

const EFFORT_ARROWS = new Map<string, 1 | -1>([
  ["ArrowLeft", -1],
  ["ArrowRight", 1]
])

/**
 * The effort a selection starts with: the one it asks for, else the
 * model's default, so the default is just the effort that's selected.
 */
const chosenEffort = (
  capabilities: T3CodeCapabilities,
  selection: Selection
) => {
  const option = effortOption(capabilities, selection)
  return option === null || selection === null
    ? null
    : (selection.options[option.id] ?? option.default)
}

/**
 * The selection for a row and an effort; other options keep theirs. The
 * model's default effort isn't stored, so it follows T3 Code's.
 */
const selectionAt = (
  capabilities: T3CodeCapabilities,
  current: Selection,
  key: string,
  effort: string | null
) => {
  if (key === DEFAULT_MODEL_ROW) return null
  const same =
    current !== null && modelKey(current.instanceId, current.model) === key
  const base = same ? current : selectionFor(capabilities, key)
  if (base === null) return null
  const option = effortOption(capabilities, base)
  if (option === null) return base
  const rest = Object.fromEntries(
    Object.entries(base.options).filter(([id]) => id !== option.id)
  )
  return {
    ...base,
    options:
      effort === null || effort === option.default
        ? rest
        : { ...rest, [option.id]: effort }
  }
}

/**
 * The model and effort tickets start with, picked like the slash menu: a
 * search, a tab per provider, the models grouped by provider (favorites
 * first) and the highlighted model's effort beside the list.
 */
export function ModelCombobox({
  selection,
  capabilities,
  trigger = "field",
  onChange
}: Readonly<{
  selection: Selection
  capabilities: T3CodeCapabilities | null
  // "chip": a composer field, like the new-ticket tray's.
  trigger?: "field" | "chip"
  onChange: (selection: Selection) => void
}>) {
  const [open, setOpen] = useState(false)
  const effort =
    capabilities === null ? null : chosenEffort(capabilities, selection)
  const provider =
    selection === null
      ? null
      : (capabilities?.providers.find(
          (candidate) => candidate.instanceId === selection.instanceId
        ) ?? null)
  // The account only tells apart two providers of the same kind (two
  // Claude accounts); otherwise the logo says enough.
  const sameKind =
    provider === null
      ? 0
      : (capabilities?.providers.filter(
          (candidate) => candidate.driverKind === provider.driverKind
        ).length ?? 0)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={capabilities === null}
        render={
          <ModelTrigger
            size={trigger}
            aria-label={m.t3code_launch_model_label()}
            logo={
              <ProviderLogo
                driverKind={
                  selection === null ? null : (provider?.driverKind ?? "")
                }
              />
            }
            name={
              selection === null
                ? m.t3code_launch_model_default()
                : modelName(capabilities, selection)
            }
            detail={sameKind > 1 ? (provider?.name ?? null) : null}
            effort={effort === null ? null : effortLabel(effort)}
          />
        }
      />
      <PopoverContent
        align={trigger === "chip" ? "start" : "end"}
        sideOffset={6}
        className="w-[min(36rem,calc(100vw-2rem))] overflow-hidden p-0"
      >
        {capabilities === null ? null : (
          <ModelMenu
            capabilities={capabilities}
            selection={selection}
            onPick={(next) => {
              onChange(next)
              setOpen(false)
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

function ModelMenu({
  capabilities,
  selection,
  onPick
}: Readonly<{
  capabilities: T3CodeCapabilities
  selection: Selection
  onPick: (selection: Selection) => void
}>) {
  const current =
    selection === null
      ? DEFAULT_MODEL_ROW
      : modelKey(selection.instanceId, selection.model)
  const [tab, setTab] = useState("all")
  const [query, setQuery] = useState("")
  // The effort per model while the menu is open, starting from the saved
  // one; a model not touched yet has its default.
  const [efforts, setEfforts] = useState<Record<string, string | null>>(() => ({
    [current]: chosenEffort(capabilities, selection)
  }))
  // Whether focus is in the effort pane, for the footer's keys.
  const [inEffort, setInEffort] = useState(false)
  const paneRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true })
  }, [])
  const tabs = modelTabs(capabilities, m.t3code_model_tab_all())
  const rows = modelRows(
    capabilities,
    tab,
    query,
    m.t3code_launch_model_default()
  )
  const favorites = new Set(
    modelGroups(capabilities).flatMap((group) =>
      group.models.filter((model) => model.favorite).map((model) => model.value)
    )
  )
  const effortFor = (key: string) =>
    efforts[key] ?? chosenEffort(capabilities, selectionFor(capabilities, key))
  const pick = (key: string, effort = effortFor(key)) =>
    onPick(selectionAt(capabilities, selection, key, effort))

  return (
    <CommandMenu
      // A fixed height, so switching providers doesn't resize the menu.
      stretch
      className="@container flex h-[min(32rem,75vh)] flex-col"
      items={rows}
      initialValue={current}
      resetKey={`${tab}\u0000${query}`}
      onSelect={(item) => pick(item.value)}
    >
      <ModelSearch
        ref={searchRef}
        query={query}
        onQueryChange={setQuery}
        onStepTab={(by) => setTab(stepTab(tabs, tab, by))}
        onStepEffort={(key, by) => {
          // → enters the pane, like a submenu; while it's hidden (a
          // narrow menu), the arrows step the effort from here.
          if (by === 1 && focusEffort(paneRef.current)) return
          const option = effortOption(
            capabilities,
            selectionFor(capabilities, key)
          )
          if (option === null || paneRef.current?.checkVisibility()) return
          const values = option.values
          const at = values.indexOf(effortFor(key) ?? "")
          const next =
            values[Math.min(Math.max(at + by, 0), values.length - 1)] ?? null
          setEfforts((all) => ({ ...all, [key]: next }))
        }}
      />
      <CommandMenuTabs
        tabs={tabs}
        value={tab}
        onValueChange={setTab}
        tabsLabel={m.t3code_model_tabs_label()}
      />
      <div className="flex min-h-0 flex-1 border-t border-border/60">
        <CommandMenuList
          divider={false}
          renderItem={(item) => (
            <CommandMenuItem
              value={item.value}
              checked={item.value === current}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {favorites.has(item.value) ? (
                <Star
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-label={m.t3code_launch_model_favorite()}
                />
              ) : null}
              {effortFor(item.value) === null ? null : (
                <span className={menuItemDetailClass}>
                  {effortLabel(effortFor(item.value) ?? "")}
                </span>
              )}
              <CommandMenuCheck
                checked={item.value === current}
                label={m.t3code_model_current()}
              />
            </CommandMenuItem>
          )}
        >
          <CommandMenuEmpty>
            {m.t3code_launch_model_no_match()}
          </CommandMenuEmpty>
        </CommandMenuList>
        <EffortPane
          ref={paneRef}
          capabilities={capabilities}
          effortFor={effortFor}
          onPick={pick}
          onBack={() => searchRef.current?.focus({ preventScroll: true })}
          onFocusChange={setInEffort}
        />
      </div>
      <ModelFooter inEffort={inEffort} />
    </CommandMenu>
  )
}

/** The keys that work where focus is: the model list or the effort. */
function ModelFooter({ inEffort }: Readonly<{ inEffort: boolean }>) {
  const pickHint = (
    <CommandMenuFooterHint
      label={m.t3code_model_hint_pick()}
      keys="Enter"
      keyLabels={keyLabels()}
    />
  )
  return (
    <CommandMenuFooter divider>
      {inEffort ? (
        <>
          <CommandMenuFooterHint
            label={m.t3code_model_hint_move()}
            keys={["ArrowUp", "ArrowDown"]}
            keyLabels={keyLabels()}
          />
          {pickHint}
          <CommandMenuFooterHint
            label={m.t3code_model_hint_back()}
            keys="ArrowLeft"
            keyLabels={keyLabels()}
          />
        </>
      ) : (
        <>
          {pickHint}
          <CommandMenuFooterHint
            label={m.t3code_model_hint_provider()}
            keys="Tab"
            keyLabels={keyLabels()}
          />
          <CommandMenuFooterHint
            label={m.t3code_model_hint_effort()}
            keys="ArrowRight"
            keyLabels={keyLabels()}
          />
        </>
      )}
    </CommandMenuFooter>
  )
}

/**
 * The search, focused on open. Tab moves between providers; → with the
 * caret at the end moves into the highlighted model's effort, like opening
 * a submenu. Otherwise the arrows move the caret.
 */
function ModelSearch({
  ref,
  query,
  onQueryChange,
  onStepTab,
  onStepEffort
}: Readonly<{
  ref: RefObject<HTMLInputElement | null>
  query: string
  onQueryChange: (query: string) => void
  onStepTab: (by: 1 | -1) => void
  onStepEffort: (key: string, by: 1 | -1) => void
}>) {
  const highlighted = useHighlightedItem()
  return (
    <CommandMenuInput
      ref={ref}
      aria-label={m.t3code_launch_model_search()}
      placeholder={m.t3code_launch_model_search()}
      value={query}
      onChange={(event) => onQueryChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Tab") {
          event.preventDefault()
          onStepTab(event.shiftKey ? -1 : 1)
          return
        }
        const arrow = EFFORT_ARROWS.get(event.key)
        const input = event.currentTarget
        const atEnd =
          input.selectionStart === query.length &&
          input.selectionEnd === query.length
        // ← only steps the effort of a hidden pane, so it never fights
        // the caret in a query.
        const free = arrow === 1 ? atEnd : query === ""
        if (arrow === undefined || !free || highlighted === undefined) return
        event.preventDefault()
        onStepEffort(highlighted.value, arrow)
      }}
    />
  )
}
