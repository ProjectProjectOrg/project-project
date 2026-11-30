import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption
} from "@lexical/react/LexicalTypeaheadMenuPlugin"
import {
  $setSelection,
  COMMAND_PRIORITY_NORMAL,
  type LexicalEditor,
  type TextNode
} from "lexical"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode
} from "react"
import { createPortal } from "react-dom"

import type { KeyLabels } from "../../components/command-menu"
import { slashTriggerMatch } from "./slash-menu-items"
import { SlashMenuPanel, type SlashMenuGroup } from "./slash-menu-panel"
import { SlashMenuFrame, SlashMenuKeys } from "./slash-menu-view"

// Lexical's typeahead re-adds its anchor every keystroke, replaying the open animation.
export function useSlashMenuHost() {
  const [host] = useState(() => document.createElement("div"))
  useLayoutEffect(() => {
    document.body.append(host)
    return () => host.remove()
  }, [host])
  return host
}

export function useCloseSlashMenuOnOutsidePress(
  editor: LexicalEditor,
  open: boolean
) {
  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (editor.getRootElement()?.contains(target) === true) return
      if (
        target instanceof Element &&
        target.closest("[data-slash-menu-frame]")
      )
        return
      editor.update(() => $setSelection(null))
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true)
  }, [editor, open])
}

class SlashCommandOption extends MenuOption {}

export type SlashCommandPluginProps = Readonly<{
  groups: (query: string) => ReadonlyArray<SlashMenuGroup>
  onPick: (key: string, editor: LexicalEditor) => void
  showGroupLabels: boolean
  renderPreview?: (key: string) => ReactNode
  listLabel: string
  empty: (query: string) => string
  selectLabel: string
  keyLabels: KeyLabels
}>

export function SlashCommandPlugin({
  groups,
  onPick,
  showGroupLabels,
  renderPreview,
  listLabel,
  empty,
  selectLabel,
  keyLabels
}: SlashCommandPluginProps) {
  const [editor] = useLexicalComposerContext()
  const [query, setQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const host = useSlashMenuHost()
  useCloseSlashMenuOnOutsidePress(editor, open)

  const shown = useMemo(
    () => (query === null ? [] : groups(query)),
    [groups, query]
  )
  const options = useMemo(
    () =>
      shown.flatMap((group) =>
        group.entries.map((entry) => new SlashCommandOption(entry.key))
      ),
    [shown]
  )

  const onSelectOption = useCallback(
    (
      option: SlashCommandOption,
      nodeToReplace: TextNode | null,
      closeMenu: () => void
    ) => {
      editor.update(() => {
        nodeToReplace?.remove()
        onPick(option.key, editor)
        closeMenu()
      })
    },
    [editor, onPick]
  )

  return (
    <LexicalTypeaheadMenuPlugin<SlashCommandOption>
      commandPriority={COMMAND_PRIORITY_NORMAL}
      onQueryChange={setQuery}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      onSelectOption={onSelectOption}
      triggerFn={slashTriggerMatch}
      options={options}
      menuRenderFn={(anchorRef, itemProps, matchingString) =>
        anchorRef.current === null
          ? null
          : createPortal(
              <SlashMenuFrame
                editor={editor}
                query={matchingString}
                canPreview={renderPreview !== undefined}
              >
                {({ preview, ...frame }) => (
                  <SlashMenuPanel
                    {...frame}
                    renderPreview={preview ? renderPreview : undefined}
                    groups={shown}
                    showGroupLabels={showGroupLabels}
                    size="fit"
                    listLabel={listLabel}
                    empty={empty(matchingString)}
                    selectLabel={selectLabel}
                    keyLabels={keyLabels}
                    keys={<SlashMenuKeys editor={editor} />}
                    onPick={(key) => {
                      const option = itemProps.options.find(
                        (candidate) => candidate.key === key
                      )
                      if (option !== undefined)
                        itemProps.selectOptionAndCleanUp(option)
                    }}
                  />
                )}
              </SlashMenuFrame>,
              host
            )
      }
    />
  )
}
