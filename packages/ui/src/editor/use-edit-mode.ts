import { useHotkey, type AppHotkey } from "@tanstack/react-hotkeys"
import type { LexicalEditor } from "lexical"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject
} from "react"
import { flushSync } from "react-dom"

let caret: typeof import("./place-caret") | undefined
const loadCaret = async () => (caret ??= await import("./place-caret"))

export function useEditMode({
  editorRef,
  rootRef,
  startHotkey,
  initial = false
}: Readonly<{
  editorRef: RefObject<LexicalEditor | null>
  rootRef: RefObject<HTMLElement | null>
  // The app's hotkey that starts editing (E); null for none.
  startHotkey: AppHotkey | null
  initial?: boolean
}>) {
  const [editing, setEditing] = useState(initial)
  const wasEditingRef = useRef(editing)

  useEffect(() => {
    void loadCaret().catch(() => {})
  }, [])

  useEffect(() => {
    const wasEditing = wasEditingRef.current
    wasEditingRef.current = editing
    if (editing || !wasEditing) return
    const active = document.activeElement
    const lost =
      active === null ||
      active === document.body ||
      (rootRef.current?.contains(active) ?? false)
    if (lost) rootRef.current?.focus({ preventScroll: true })
  }, [editing, rootRef])

  const startEditingAt = useCallback(
    (range: Range | null) => {
      const editor = editorRef.current
      if (editor === null) return
      flushSync(() => {
        editor.setEditable(true)
        setEditing(true)
      })
      if (caret !== undefined) caret.placeCaret(editor, range)
      else void loadCaret().then(({ placeCaret }) => placeCaret(editor, range))
    },
    [editorRef]
  )

  const startEditing = useCallback(() => {
    const editor = editorRef.current
    if (editor === null) return
    startEditingAt(selectedRangeIn(editor.getRootElement()))
  }, [editorRef, startEditingAt])

  const stopEditing = useCallback(() => {
    editorRef.current?.blur()
    setEditing(false)
  }, [editorRef])

  const stopFromEvent = useEffectEvent(stopEditing)

  useHotkey(startHotkey, startEditing, {
    enabled: !editing,
    requireReset: true
  })

  useEffect(() => {
    if (!editing) return undefined
    const app = document.getElementById("root")
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || !(app?.contains(target) ?? false)) return
      if (rootRef.current?.contains(target) ?? false) return
      stopFromEvent()
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [editing, rootRef])

  useHotkey("Escape", stopEditing, {
    target: rootRef,
    enabled: editing,
    preventDefault: false,
    conflictBehavior: "allow"
  })

  return { editing, startEditing, startEditingAt, stopEditing }
}

const selectedRangeIn = (root: HTMLElement | null) => {
  const selection = window.getSelection()
  if (root === null || selection === null || selection.isCollapsed) return null
  const range = selection.getRangeAt(0).cloneRange()
  if (!range.intersectsNode(root)) return null
  const bounds = document.createRange()
  bounds.selectNodeContents(root)
  if (range.compareBoundaryPoints(Range.START_TO_START, bounds) < 0)
    range.setStart(bounds.startContainer, bounds.startOffset)
  if (range.compareBoundaryPoints(Range.END_TO_END, bounds) > 0)
    range.setEnd(bounds.endContainer, bounds.endOffset)
  return range.collapsed ? null : range
}
