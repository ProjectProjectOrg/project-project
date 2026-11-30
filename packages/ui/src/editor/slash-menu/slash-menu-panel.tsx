import {
  useMemo,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject
} from "react"

import {
  CommandMenu,
  CommandMenuEmpty,
  CommandMenuFooter,
  CommandMenuFooterHint,
  CommandMenuItem,
  CommandMenuList,
  CommandMenuShortcut,
  CommandMenuTabs,
  useHighlightedItem,
  type CommandMenuItemData,
  type KeyLabels
} from "../../components/command-menu"
import { popupSurfaceClass } from "../../components/menu-styles"
import type { IconComponent } from "../../lib/icon"
import { cn } from "../../lib/utils"
import { SLASH_MENU_BODY_REM } from "./slash-menu-fit"

/** One row of a slash menu: what it's called, its icon and what's on its right. */
export type SlashMenuEntry = Readonly<{
  key: string
  label: string
  icon?: IconComponent
  // Plain detail on the right ("Synced"), a literal to type, or a shortcut.
  meta?: string | null
  literal?: string | null
  shortcut?: string | null
}>

/** A labelled run of entries. A null label hides the group's heading. */
export type SlashMenuGroup = Readonly<{
  label: string | null
  entries: ReadonlyArray<SlashMenuEntry>
}>

export type SlashMenuTabOption = Readonly<{
  value: string
  label: string
  count: number
}>

function SlashMenuPanelPreview({
  renderPreview
}: Readonly<{ renderPreview: (key: string) => ReactNode }>) {
  const row = useHighlightedItem()
  return (
    <div
      data-slash-menu-preview
      className="flex min-w-0 flex-1 border-t border-l border-border/60"
    >
      {row === undefined ? null : renderPreview(row.value)}
    </div>
  )
}

function SlashMenuFooter({
  keyLabels,
  selectLabel,
  tabsHint
}: Readonly<{
  keyLabels: KeyLabels
  selectLabel: string
  tabsHint: string | null
}>) {
  const row = useHighlightedItem()
  return (
    <CommandMenuFooter>
      <CommandMenuFooterHint
        keyLabels={keyLabels}
        label={selectLabel}
        keys="↑↓"
      />
      {tabsHint === null ? null : (
        <CommandMenuFooterHint
          keyLabels={keyLabels}
          label={tabsHint}
          keys="tab"
        />
      )}
      {row === undefined ? null : (
        <span className="ml-auto flex min-w-0 items-center gap-1.5 text-foreground">
          <span className="truncate">{row.label}</span>
          <CommandMenuShortcut
            keyLabels={keyLabels}
            keys="enter"
            className="ml-0"
          />
        </span>
      )}
    </CommandMenuFooter>
  )
}

function SlashMenuRow({
  entry,
  detachRef
}: Readonly<{
  entry: SlashMenuEntry
  detachRef: RefObject<boolean> | undefined
}>) {
  return (
    <CommandMenuItem
      value={entry.key}
      onClick={(event) => {
        if (detachRef !== undefined) detachRef.current = event.altKey
      }}
    >
      <span className="min-w-0 flex-1 truncate">{entry.label}</span>
      {entry.meta ? (
        <span className="shrink-0 text-caption text-muted-foreground">
          {entry.meta}
        </span>
      ) : null}
      {entry.literal ? (
        <code className="shrink-0 font-mono text-micro text-muted-foreground">
          {entry.literal}
        </code>
      ) : null}
      {entry.shortcut ? (
        <span className="shrink-0 text-caption text-muted-foreground">
          {entry.shortcut}
        </span>
      ) : null}
    </CommandMenuItem>
  )
}

export type SlashMenuPanelProps = Readonly<{
  groups: ReadonlyArray<SlashMenuGroup>
  // Shows each group's heading; off for a single unnamed list.
  showGroupLabels: boolean
  // Tabs above the list, when there is more than one.
  tabs?: Readonly<{
    options: ReadonlyArray<SlashMenuTabOption>
    value: string
    onChange: (value: string) => void
    label: string
  }>
  // The highlighted entry's preview, beside the list (needs the width).
  renderPreview?: (key: string) => ReactNode
  listLabel: string
  // What the list says when nothing matches the query.
  empty: string
  // "fixed" keeps one height while tabs or the query change the rows, as in
  // ticket descriptions; "fit" shrinks to the rows (up to the same height),
  // for a short list of your own.
  size?: "fixed" | "fit"
  selectLabel: string
  keyLabels: KeyLabels
  // Set when an entry is clicked with Alt held (detaches a synced block).
  detachRef?: RefObject<boolean>
  onPick: (key: string) => void
  // What drives the keyboard: SlashMenuKeys in an editor,
  // SlashMenuInputKeys from an input.
  keys: ReactNode
  ref?: Ref<HTMLDivElement>
  className?: string
  style?: CSSProperties
}> &
  Readonly<Record<`data-${string}`, string | undefined>>

/*
 * SlashMenuPanel: the menu "/" opens in an editor, for any entries: groups
 * of rows with an icon, a label and a detail, optional tabs, an optional
 * preview of the highlighted row, and a footer with the keys. What the
 * entries are, and what picking one does, belong to whoever opens it.
 */
export function SlashMenuPanel({
  groups,
  showGroupLabels,
  tabs,
  renderPreview,
  listLabel,
  empty,
  size = "fixed",
  selectLabel,
  keyLabels,
  detachRef,
  onPick,
  keys,
  ref,
  className,
  style,
  ...data
}: SlashMenuPanelProps) {
  const hasTabs = tabs !== undefined && tabs.options.length > 1
  const preview = renderPreview !== undefined

  const entriesByKey = useMemo(
    () =>
      new Map(
        groups.flatMap((group) =>
          group.entries.map((entry) => [entry.key, entry] as const)
        )
      ),
    [groups]
  )
  const items = useMemo(
    () =>
      groups.flatMap((group, index) =>
        group.entries.map(
          (entry) =>
            ({
              value: entry.key,
              label: entry.label,
              icon: entry.icon,
              group: group.label ?? `group-${index}`
            }) satisfies CommandMenuItemData
        )
      ),
    [groups]
  )

  return (
    <div
      ref={ref}
      role="presentation"
      style={style}
      {...data}
      className={cn(
        // The popups' surface (Popover, menus): card, hairline, 19px corners.
        popupSurfaceClass,
        "flex w-[28rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden",
        !hasTabs && "[&_.scroll-divider]:border-t-0",
        className
      )}
    >
      <CommandMenu items={items} onSelect={(row) => onPick(row.value)}>
        {keys}
        {hasTabs ? (
          <CommandMenuTabs
            tabs={tabs.options}
            value={tabs.value}
            tabsLabel={tabs.label}
            onValueChange={tabs.onChange}
          />
        ) : null}
        <div
          className="flex min-h-0"
          style={
            size === "fixed"
              ? { height: `${SLASH_MENU_BODY_REM}rem` }
              : { maxHeight: `${SLASH_MENU_BODY_REM}rem` }
          }
        >
          <div
            className={cn(
              "flex min-w-0 flex-col",
              preview ? "w-[28rem] shrink-0" : "flex-1"
            )}
          >
            <CommandMenuList
              aria-label={listLabel}
              className={cn(
                !showGroupLabels &&
                  "[&_[role=group]>[role=presentation]]:hidden"
              )}
              renderItem={(row) => {
                const entry = entriesByKey.get(row.value)
                return entry === undefined ? null : (
                  <SlashMenuRow entry={entry} detachRef={detachRef} />
                )
              }}
            >
              <CommandMenuEmpty className="py-2 text-left text-body">
                {empty}
              </CommandMenuEmpty>
            </CommandMenuList>
          </div>
          {renderPreview === undefined ? null : (
            <SlashMenuPanelPreview renderPreview={renderPreview} />
          )}
        </div>
        <SlashMenuFooter
          keyLabels={keyLabels}
          selectLabel={selectLabel}
          tabsHint={hasTabs ? tabs.label : null}
        />
      </CommandMenu>
    </div>
  )
}

/**
 * A preview in the slash menu's side pane, laid out like the section
 * previews: icon and name, a description, then an example of what the entry
 * adds.
 */
export function SlashMenuEntryPreview({
  entryKey,
  icon,
  name,
  description,
  children
}: Readonly<{
  entryKey: string
  icon: ReactNode
  name: string
  description: string | null
  children?: ReactNode
}>) {
  return (
    <div
      key={entryKey}
      aria-hidden
      data-slash-preview={entryKey}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3"
    >
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-body font-semibold [&_svg]:size-4 [&_svg]:text-muted-foreground">
          {icon}
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </span>
        {description === null ? null : (
          <p className="text-caption text-muted-foreground">{description}</p>
        )}
      </div>
      {children === undefined ? null : (
        <div className="min-h-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_bottom,black_80%,transparent)]">
          {children}
        </div>
      )}
    </div>
  )
}
