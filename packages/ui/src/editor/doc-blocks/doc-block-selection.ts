import {
  $getClipboardDataFromSelection,
  copyToClipboard
} from "@lexical/clipboard"
import { IS_APPLE, mergeRegister } from "@lexical/utils"
import {
  $getSelection,
  $isRangeSelection,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_LOW,
  KEY_DOWN_COMMAND,
  KEY_ESCAPE_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey
} from "lexical"

import {
  $docBlockAtSelection,
  $docBlocks,
  $docBlocksByKey,
  $duplicateDocBlocks,
  $editDocBlock,
  $moveDocBlock,
  $removeDocBlocks,
  $selectDocBlocks,
  type DocBlockDirection
} from "./doc-blocks"

/*
 * Selected blocks, as Notion has them: Escape selects the block you're in,
 * the arrows move the selection and Shift extends it, Enter goes back to
 * typing, Backspace deletes, Mod+D duplicates, Mod+Shift+arrows move, and
 * copy and cut take whole blocks. Mod+D and Mod+Shift+arrows also work on
 * the caret's block while typing. The caret is gone meanwhile; the root
 * keeps focus so the keys still reach the editor.
 */

const ATTRIBUTE = "data-block-selected"
const ROOT_ATTRIBUTE = "data-blocks-selected"

const isMod = (event: KeyboardEvent) =>
  IS_APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey

export const moveShortcut = (event: KeyboardEvent) =>
  isMod(event) && event.shiftKey && !event.altKey
    ? event.key === "ArrowUp"
      ? "up"
      : event.key === "ArrowDown"
        ? "down"
        : null
    : null

export const isDuplicateShortcut = (event: KeyboardEvent) =>
  isMod(event) && !event.shiftKey && !event.altKey && event.key === "d"

// Mod+Shift+arrows and Mod+D while typing: the caret's block.
const $onCaretKey = (event: KeyboardEvent) => {
  const move = moveShortcut(event)
  if (move === null && !isDuplicateShortcut(event)) return false
  const block = $docBlockAtSelection()
  if (block === null) return false
  event.preventDefault()
  if (move !== null) $moveDocBlock(block, move)
  else $duplicateDocBlocks([block])
  return true
}

export type BlockSelection = ReturnType<typeof createBlockSelection>

export function createBlockSelection(editor: LexicalEditor) {
  let keys: ReadonlyArray<NodeKey> = []
  // The block Shift+arrows extend from.
  let anchor: NodeKey | null = null
  let marked: HTMLElement[] = []
  const listeners = new Set<() => void>()

  const paint = () => {
    for (const element of marked) element.removeAttribute(ATTRIBUTE)
    marked = keys
      .map((key) => editor.getElementByKey(key))
      .filter((element): element is HTMLElement => element !== null)
    for (const element of marked) element.setAttribute(ATTRIBUTE, "")
    // The browser puts its caret back in the text by itself; while blocks
    // are selected it stays hidden, and keys go to the blocks.
    editor.getRootElement()?.toggleAttribute(ROOT_ATTRIBUTE, keys.length > 0)
  }

  const set = (next: ReadonlyArray<NodeKey>, from: NodeKey | null = null) => {
    keys = next
    anchor = next.length === 0 ? null : (from ?? next[0] ?? null)
    paint()
    for (const listener of listeners) listener()
  }

  const clear = () => {
    if (keys.length > 0) set([])
  }

  // Call inside an update: selects the blocks and drops the caret.
  const $select = (blocks: ReadonlyArray<LexicalNode>) => {
    $setSelection(null)
    set(blocks.map((block) => block.getKey()))
  }

  const $edit = (block: LexicalNode | null) => {
    set([])
    if (block !== null) $editDocBlock(block)
  }

  // The selected blocks in document order.
  const $ordered = () => {
    const chosen = new Set(keys)
    return $docBlocks().filter((block) => chosen.has(block.getKey()))
  }

  const $step = (direction: DocBlockDirection, extend: boolean) => {
    const all = $docBlocks()
    const ordered = $ordered()
    const edge = direction === "up" ? ordered[0] : ordered.at(-1)
    if (edge === undefined) return
    const index = all.findIndex((block) => block.is(edge))
    const next = all[index + (direction === "up" ? -1 : 1)]
    if (next === undefined) return
    if (!extend) {
      $select([next])
      return
    }
    const from = all.findIndex((block) => block.getKey() === anchor)
    const to = all.findIndex((block) => block.is(next))
    const [start, end] = from <= to ? [from, to] : [to, from]
    const keep = anchor
    $setSelection(null)
    set(
      all.slice(start, end + 1).map((block) => block.getKey()),
      keep
    )
  }

  // Copies the selected blocks as the clipboard has them for any selection
  // (rich, Lexical and plain text), then puts the block selection back.
  const $copy = () => {
    const blocks = $ordered()
    const selection = $selectDocBlocks(blocks)
    if (selection === null) return
    const data = $getClipboardDataFromSelection(selection)
    $setSelection(null)
    void copyToClipboard(editor, null, data)
  }

  const $onKeyDown = (event: KeyboardEvent) => {
    if (keys.length === 0) return $onCaretKey(event)
    const handled = (run: () => void) => {
      event.preventDefault()
      run()
      return true
    }
    const move = moveShortcut(event)
    if (move !== null)
      return handled(() => {
        const blocks = $ordered()
        const ordered = move === "up" ? blocks : blocks.toReversed()
        for (const block of ordered) if (!$moveDocBlock(block, move)) return
        $select(blocks)
      })
    if (isDuplicateShortcut(event))
      return handled(() => $select($duplicateDocBlocks($ordered())))
    if (isMod(event) && !event.shiftKey && !event.altKey)
      switch (event.key) {
        case "a":
          return handled(() => $select($docBlocks()))
        case "c":
          return handled($copy)
        case "x":
          return handled(() => {
            $copy()
            $edit($removeDocBlocks($ordered()))
          })
        default:
          return false
      }
    if (isMod(event) || event.altKey) return false
    switch (event.key) {
      case "Escape":
        return handled(() => set([]))
      case "ArrowUp":
      case "ArrowDown":
        return handled(() =>
          $step(event.key === "ArrowUp" ? "up" : "down", event.shiftKey)
        )
      case "Enter":
        return handled(() => $edit($ordered().at(-1) ?? null))
      case "Backspace":
      case "Delete":
        return handled(() => $edit($removeDocBlocks($ordered())))
      default:
        // Typing doesn't replace selected blocks; it does nothing.
        if (event.key.length === 1) {
          event.preventDefault()
          return true
        }
        return false
    }
  }

  const register = () =>
    mergeRegister(
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        $onKeyDown,
        COMMAND_PRIORITY_CRITICAL
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        () => {
          const selection = $getSelection()
          if (!$isRangeSelection(selection)) return false
          // An open typeahead menu (slash, mentions) takes Escape itself.
          if (editor.getRootElement()?.hasAttribute("aria-controls"))
            return false
          const block = $docBlockAtSelection()
          if (block === null) return false
          $select([block])
          return true
        },
        COMMAND_PRIORITY_LOW
      ),
      // A click in the text ends the block selection.
      editor.registerRootListener((root, previous) => {
        previous?.removeEventListener("pointerdown", clear)
        root?.addEventListener("pointerdown", clear)
      }),
      () => editor.getRootElement()?.removeEventListener("pointerdown", clear),
      editor.registerUpdateListener(({ editorState }) => {
        if (keys.length === 0) return
        // Blocks removed by someone else drop out of the selection.
        const alive = editorState.read(() =>
          $docBlocksByKey(keys).map((block) => block.getKey())
        )
        if (alive.length !== keys.length) set(alive)
        else paint()
      }),
      () => set([])
    )

  return {
    keys: () => keys,
    set,
    $select,
    $ordered,
    register,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
