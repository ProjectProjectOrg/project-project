import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { mergeRegister } from "@lexical/utils"
import {
  $createNodeSelection,
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  $setSelection,
  CLICK_COMMAND,
  COMMAND_PRIORITY_LOW,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ESCAPE_COMMAND,
  type LexicalEditor,
  type NodeKey
} from "lexical"
import { useCallback, useEffect, useSyncExternalStore } from "react"

export const isInteractiveTarget = (
  target: EventTarget | null,
  selector: string
) => target instanceof Element && target.closest(selector) !== null

type PointerSelectEvent = Readonly<{
  target: EventTarget | null
  preventDefault: () => void
}>

// One update listener per editor tells every decorator whether it is
// selected, instead of one listener per decorator reading the selection.
const createSelectionStore = (editor: LexicalEditor) => {
  const listeners = new Map<NodeKey, Set<() => void>>()
  let selected = new Set<NodeKey>()
  let unregister: (() => void) | null = null

  const $selectedKeys = () => {
    const keys = new Set<NodeKey>()
    const selection = $getSelection()
    if (selection === null) return keys
    for (const node of selection.getNodes()) {
      const key = node.getKey()
      if (listeners.has(key) && node.isSelected(selection)) keys.add(key)
    }
    return keys
  }

  const refresh = () => {
    const previous = selected
    selected = editor.getEditorState().read($selectedKeys, { editor })
    for (const key of new Set([...previous, ...selected]))
      if (previous.has(key) !== selected.has(key))
        for (const listener of listeners.get(key) ?? []) listener()
  }

  const subscribe = (key: NodeKey, listener: () => void) => {
    const forKey = listeners.get(key) ?? new Set<() => void>()
    forKey.add(listener)
    listeners.set(key, forKey)
    unregister ??= editor.registerUpdateListener(refresh)
    refresh()
    return () => {
      forKey.delete(listener)
      if (forKey.size === 0) listeners.delete(key)
      if (listeners.size > 0 || unregister === null) return
      unregister()
      unregister = null
    }
  }

  return { subscribe, isSelected: (key: NodeKey) => selected.has(key) }
}

const stores = new WeakMap<
  LexicalEditor,
  ReturnType<typeof createSelectionStore>
>()

const selectionStore = (editor: LexicalEditor) => {
  const existing = stores.get(editor)
  if (existing !== undefined) return existing
  const store = createSelectionStore(editor)
  stores.set(editor, store)
  return store
}

export type DecoratorSelectionOptions = Readonly<{
  interactive: string
  onRemove?: () => boolean
  removable?: boolean
}>

export type DecoratorSelection = Readonly<{
  isSelected: boolean
  select: () => void
  remove: () => void
  selectOnPointer: (event: PointerSelectEvent) => void
}>

export function useDecoratorSelection(
  nodeKey: NodeKey,
  { interactive, onRemove, removable = true }: DecoratorSelectionOptions
) {
  const [editor] = useLexicalComposerContext()
  const store = selectionStore(editor)
  const isSelected = useSyncExternalStore(
    useCallback(
      (listener: () => void) => store.subscribe(nodeKey, listener),
      [store, nodeKey]
    ),
    () => store.isSelected(nodeKey)
  )

  const select = useCallback(() => {
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add(nodeKey)
      $setSelection(selection)
    })
  }, [editor, nodeKey])

  const clearSelection = useCallback(() => {
    editor.update(() => {
      const selection = $getSelection()
      if ($isNodeSelection(selection)) selection.clear()
    })
  }, [editor])

  const remove = useCallback(() => {
    editor.update(() => {
      $getNodeByKey(nodeKey)?.remove()
    })
  }, [editor, nodeKey])

  const selectOnPointer = useCallback(
    (event: PointerSelectEvent) => {
      if (isInteractiveTarget(event.target, interactive)) return
      event.preventDefault()
      const root = editor.getRootElement()
      if (root && document.activeElement !== root)
        root.focus({ preventScroll: true })
      select()
    },
    [editor, interactive, select]
  )

  useEffect(
    () =>
      editor.registerCommand(
        CLICK_COMMAND,
        (event: MouseEvent) => {
          const element = editor.getElementByKey(nodeKey)
          const target = event.target
          if (!element || !(target instanceof Node)) return false
          if (!element.contains(target)) return false
          if (isInteractiveTarget(target, interactive)) return false
          const native = window.getSelection()
          if (
            native !== null &&
            !native.isCollapsed &&
            element.contains(native.anchorNode)
          )
            return false
          event.preventDefault()
          select()
          return true
        },
        COMMAND_PRIORITY_LOW
      ),
    [editor, nodeKey, interactive, select]
  )

  useEffect(() => {
    if (!isSelected) return
    const onDelete = (event: KeyboardEvent | null) => {
      if (!removable || !$isNodeSelection($getSelection())) return false
      event?.preventDefault()
      if (onRemove !== undefined) return onRemove()
      remove()
      return true
    }

    return mergeRegister(
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        onDelete,
        COMMAND_PRIORITY_LOW
      ),
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        onDelete,
        COMMAND_PRIORITY_LOW
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        () => {
          clearSelection()
          return true
        },
        COMMAND_PRIORITY_LOW
      )
    )
  }, [editor, isSelected, clearSelection, remove, onRemove, removable])

  return { isSelected, select, remove, selectOnPointer }
}
