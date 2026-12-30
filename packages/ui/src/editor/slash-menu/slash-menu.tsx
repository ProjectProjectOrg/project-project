import type { Library } from "@pp/shared"
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject
} from "react"

import { useCommandMenu } from "../../components/command-menu"
import { keyLabelsFrom } from "../../lib/keyLabels"
import { m } from "../messages"
import {
  ItemIcon,
  itemIcon,
  itemLiteral,
  itemMeta,
  itemName,
  itemShortcut,
  SECTION_LABELS,
  TAB_LABELS
} from "./slash-menu-item"
import type { SlashSection, SlashTab, SlashTabCount } from "./slash-menu-items"
import { SlashMenuPanel, type SlashMenuGroup } from "./slash-menu-panel"
import { SlashMenuPreview } from "./slash-menu-preview"

export type SlashMenuModel = Readonly<{
  tab: SlashTab
  tabs: ReadonlyArray<SlashTabCount>
  sections: ReadonlyArray<SlashSection>
}>

const showsSectionLabel = (menu: SlashMenuModel) =>
  menu.tab === "all" || menu.sections.length > 1

// Arrow keys, Enter (Alt+Enter detaches a synced block) and the active
// descendant, from a text input that keeps focus while the menu is open.
export function SlashMenuInputKeys({
  input,
  detachRef
}: Readonly<{
  input: HTMLInputElement | null
  detachRef?: RefObject<boolean>
}>) {
  const { move, select, rows, highlight, listId } = useCommandMenu()
  const rowsRef = useRef(rows)
  useLayoutEffect(() => {
    rowsRef.current = rows
  }, [rows])

  useEffect(() => {
    if (input === null) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        move(event.key === "ArrowDown" ? 1 : -1, event.repeat)
        return
      }
      if (event.key !== "Enter") return
      const index = highlight.get()
      const row = index === null ? undefined : rowsRef.current[index]
      if (row === undefined) return
      event.preventDefault()
      if (detachRef !== undefined) detachRef.current = event.altKey
      select(row)
    }
    const point = () => {
      const index = highlight.get()
      if (index === null) input.removeAttribute("aria-activedescendant")
      else input.setAttribute("aria-activedescendant", `${listId}-${index}`)
    }
    point()
    input.setAttribute("role", "combobox")
    input.setAttribute("aria-expanded", "true")
    input.setAttribute("aria-controls", listId)
    input.addEventListener("keydown", onKeyDown)
    const unsubscribe = highlight.subscribe(point)
    return () => {
      input.removeEventListener("keydown", onKeyDown)
      unsubscribe()
      input.removeAttribute("role")
      input.removeAttribute("aria-expanded")
      input.removeAttribute("aria-controls")
      input.removeAttribute("aria-activedescendant")
    }
  }, [detachRef, highlight, input, listId, move, select])

  return null
}

export type SlashMenuProps = Readonly<{
  menu: SlashMenuModel
  query: string
  library: Library
  // Shows the highlighted item's preview beside the list (needs the width).
  preview: boolean
  // Set to true when the pick should detach a synced block (Alt).
  detachRef: RefObject<boolean>
  onPick: (key: string) => void
  onTab: (tab: SlashTab) => void
  // What drives the keyboard: SlashMenuKeys in the editor,
  // SlashMenuInputKeys from an input.
  keys: ReactNode
  ref?: Ref<HTMLDivElement>
  className?: string
  style?: CSSProperties
}> &
  Readonly<Record<`data-${string}`, string | undefined>>

/*
 * SlashMenu: what "/" opens in the editor: tabs (all, blocks, Markdown),
 * the items in sections, a preview of the highlighted one, and a footer
 * with the keys. Positioning and the keyboard belong to whoever opens it.
 */
export function SlashMenu({
  menu,
  query,
  library,
  preview,
  detachRef,
  onPick,
  onTab,
  keys,
  ref,
  className,
  style,
  ...data
}: SlashMenuProps) {
  const itemsByKey = useMemo(
    () =>
      new Map(
        menu.sections.flatMap((section) =>
          section.items.map((item) => [item.key, item] as const)
        )
      ),
    [menu.sections]
  )
  const groups = useMemo(
    () =>
      menu.sections.map(
        (section) =>
          ({
            label: SECTION_LABELS[section.section](),
            entries: section.items.map((item) => ({
              key: item.key,
              label: itemName(item),
              icon: itemIcon(item),
              meta: itemMeta(item),
              literal: itemLiteral(item),
              shortcut: itemShortcut(item)
            }))
          }) satisfies SlashMenuGroup
      ),
    [menu.sections]
  )
  const tabOptions = useMemo(
    () =>
      menu.tabs.map((entry) => ({
        value: entry.tab,
        label: TAB_LABELS[entry.tab](),
        count: entry.count
      })),
    [menu.tabs]
  )

  return (
    <SlashMenuPanel
      ref={ref}
      style={style}
      className={className}
      {...data}
      groups={groups}
      showGroupLabels={showsSectionLabel(menu)}
      tabs={{
        options: tabOptions,
        value: menu.tab,
        label: m.editor_slash_tabs_label(),
        onChange: (next) => {
          const entry = menu.tabs.find((candidate) => candidate.tab === next)
          if (entry !== undefined) onTab(entry.tab)
        }
      }}
      renderPreview={
        preview
          ? (key) => {
              const item = itemsByKey.get(key)
              return item === undefined ? null : (
                <SlashMenuPreview
                  item={item}
                  icon={<ItemIcon item={item} />}
                  name={itemName(item)}
                  meta={itemMeta(item)}
                  library={library}
                />
              )
            }
          : undefined
      }
      listLabel={m.editor_slash_label()}
      empty={m.editor_slash_empty({ query })}
      selectLabel={m.editor_slash_footer_select()}
      keyLabels={keyLabelsFrom(m)}
      detachRef={detachRef}
      onPick={onPick}
      keys={keys}
    />
  )
}

// The slash menu in the editor: fixed under (or over) the "/" it was typed
// at, fitted to the editor's width, driven by the editor's keys.
