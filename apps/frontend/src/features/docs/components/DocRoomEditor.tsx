import { getExtensionDependencyFromEditor } from "@lexical/extension"
import { createYDoc, YCollabExtension } from "@lexical/y"
import { DOC_SCHEMA_VERSION } from "@pp/editor-schema/doc-nodes"
import type { DocRoomSnapshot } from "@pp/shared"
import { caretOnEdgeLine } from "@pp/ui/editor/caret-skip-extension"
import { LexicalEditor } from "@pp/ui/editor/lexical-editor"
import { $selectDocumentEnd } from "@pp/ui/editor/line-after"
import { MAKE_TICKET_COMMAND } from "@pp/ui/editor/make-ticket"
import { useHotkey } from "@tanstack/react-hotkeys"
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  type LexicalEditor as LexicalEditorType
} from "lexical"
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ComponentProps
} from "react"

import { DocPresence } from "@/features/docs/components/DocPresence"
import {
  connectDocRoom,
  type DocRoomStatus
} from "@/features/docs/lib/docRoomConnection"
import { appHotkeys } from "@/lib/appHotkeys"
import { m } from "@/paraglide/messages"

type Member = Parameters<typeof DocPresence>[0]["members"][number]

type Unsent = Readonly<{ text: string; reason: "changed" | "full" }>

export function DocRoomEditor({
  url,
  created,
  initialRoom,
  userId,
  members,
  canEdit,
  onEdit,
  onHere,
  onEditor,
  makeTicket,
  attachments
}: Readonly<{
  url: string
  created: Promise<boolean>
  initialRoom: DocRoomSnapshot | null
  userId: string
  members: ReadonlyArray<Member>
  canEdit: boolean
  onEdit: () => void
  onHere: (members: ReadonlyArray<Member>) => void
  onEditor: (editor: LexicalEditorType | null) => void
  makeTicket: ComponentProps<typeof LexicalEditor>["makeTicket"]
  attachments: ComponentProps<typeof LexicalEditor>["attachments"]
}>) {
  const [mount, setMount] = useState(0)
  const [unsent, setUnsent] = useState<Unsent | null>(null)
  return (
    <>
      {unsent === null ? null : (
        <UnsentEdits {...unsent} onDismiss={() => setUnsent(null)} />
      )}
      <RoomEditor
        key={mount}
        url={url}
        created={created}
        initialRoom={mount === 0 ? initialRoom : null}
        userId={userId}
        members={members}
        canEdit={canEdit}
        onEdit={onEdit}
        onHere={onHere}
        onEditor={onEditor}
        makeTicket={makeTicket}
        attachments={attachments}
        onReload={(text) => {
          if (text !== null) setUnsent({ text, reason: "changed" })
          setMount((count) => count + 1)
        }}
        onFull={(text) => {
          setUnsent({ text, reason: "full" })
          setMount((count) => count + 1)
        }}
        onSynced={(text) =>
          setUnsent((current) => (current?.text === text ? null : current))
        }
      />
    </>
  )
}

function RoomEditor({
  url,
  created,
  initialRoom,
  userId,
  members,
  canEdit,
  onEdit,
  onHere,
  onEditor,
  makeTicket,
  attachments,
  onReload,
  onFull,
  onSynced
}: Readonly<{
  url: string
  created: Promise<boolean>
  initialRoom: DocRoomSnapshot | null
  userId: string
  members: ReadonlyArray<Member>
  canEdit: boolean
  onEdit: () => void
  onHere: (members: ReadonlyArray<Member>) => void
  onEditor: (editor: LexicalEditorType | null) => void
  makeTicket: ComponentProps<typeof LexicalEditor>["makeTicket"]
  attachments: ComponentProps<typeof LexicalEditor>["attachments"]
  onReload: (unsent: string | null) => void
  onFull: (unsent: string) => void
  onSynced: (text: string) => void
}>) {
  const [initial] = useState(() => ({
    doc: createYDoc(initialRoom?.state),
    generation: initialRoom?.generation ?? null
  }))
  const { doc } = initial
  const hasInitialRoom = initial.generation !== null
  const [editor, setEditor] = useState<LexicalEditorType | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const takeEditor = useCallback(
    (next: LexicalEditorType | null) => {
      setEditor(next)
      onEditor(next)
    },
    [onEditor]
  )
  const collab = useMemo(
    () =>
      editor === null
        ? null
        : getExtensionDependencyFromEditor(editor, YCollabExtension).output
            .collab,
    [editor]
  )
  const [status, setStatus] = useState<DocRoomStatus>({ kind: "connecting" })
  const [canWrite, setCanWrite] = useState(hasInitialRoom && canEdit)
  const [readOnly, setReadOnly] = useState(false)
  const writable = canWrite && canEdit && !readOnly
  // Making a ticket edits the line, so only while the doc can be edited
  // here: in a read-only doc the chip would never save.
  const ticketMaking = writable ? makeTicket : undefined
  // The doc's "Make ticket" key, one of the app's hotkeys, while the cursor
  // is in this doc's body.
  useHotkey(
    appHotkeys["docs.make-ticket"],
    () => editor?.dispatchCommand(MAKE_TICKET_COMMAND, undefined),
    { target: body, enabled: ticketMaking !== undefined && editor !== null }
  )
  const reload = useEffectEvent(onReload)
  const full = useEffectEvent(onFull)
  const synced = useEffectEvent(onSynced)
  const edited = useEffectEvent(onEdit)

  useEffect(() => {
    if (collab === null) return undefined
    let disconnect: (() => void) | null = null
    let unmounted = false
    // A new doc's room opens once the server has the doc.
    void created.then((exists) => {
      if (!exists || unmounted) return
      disconnect = connectDocRoom({
        url,
        doc,
        collab,
        presence: { userId },
        initialGeneration: initial.generation,
        onStatus: (next) => {
          setStatus(next)
          if (next.kind !== "synced") return
          setCanWrite(next.canWrite)
          synced(
            editor?.getEditorState().read(() => $getRoot().getTextContent()) ??
              ""
          )
        },
        onReload: reload,
        onFull: full
      })
    })
    return () => {
      unmounted = true
      disconnect?.()
    }
  }, [collab, created, doc, editor, initial.generation, url, userId])

  const ready = hasInitialRoom || status.kind === "synced"
  useEffect(() => {
    if (!ready) return undefined
    const changed = () => edited()
    doc.on("update", changed)
    return () => doc.off("update", changed)
  }, [doc, ready])

  if (status.kind === "deleted")
    return (
      <p className="py-2 text-muted-foreground">
        {m.project_docs_room_deleted()}
      </p>
    )
  if (status.kind === "refused")
    return (
      <p className="py-2 text-muted-foreground">
        {m.project_docs_room_refused()}
      </p>
    )
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- keys bubbling up from the editor inside, which is the control
    <div
      ref={body}
      data-doc-body
      data-native-menu
      onKeyDown={(event) => {
        if (editor !== null && toTitle(editor, event.nativeEvent))
          event.preventDefault()
      }}
      // The doc sits on --surface-2, the code blocks' own surface: they
      // take the one below it to show.
      className="relative flex min-w-0 flex-1 flex-col py-2 [--code-surface:var(--surface-1)]"
    >
      {status.kind === "offline" ? (
        <p className="mb-2 text-caption text-muted-foreground">
          {m.project_docs_room_offline()}
        </p>
      ) : null}
      {editor !== null && collab !== null && status.kind === "synced" ? (
        <DocPresence
          editor={editor}
          collab={collab}
          awareness={status.awareness}
          userId={userId}
          members={members}
          onHere={onHere}
        />
      ) : null}
      <LexicalEditor
        markdown=""
        editorRef={takeEditor}
        size="reading"
        editable={writable}
        placeholder={ready ? m.project_docs_placeholder() : ""}
        makeTicket={ticketMaking}
        attachments={attachments}
        blockHandles
        collab={{
          doc,
          schemaVersion: DOC_SCHEMA_VERSION,
          synced: hasInitialRoom,
          onStatus: (next) => setReadOnly(next.kind === "readonly")
        }}
      />
      <div
        aria-hidden
        className="min-h-96 flex-1 cursor-text"
        onMouseDown={(event) => {
          if (editor === null || !editor.isEditable()) return
          event.preventDefault()
          editor.update($selectDocumentEnd)
          editor.focus()
        }}
      />
    </div>
  )
}

function UnsentEdits({
  text,
  reason,
  onDismiss
}: Unsent & Readonly<{ onDismiss: () => void }>) {
  return (
    <div className="mb-3 rounded-lg border p-3 text-caption">
      <p className="mb-2">
        {reason === "full"
          ? m.project_docs_room_full()
          : m.project_docs_room_unsent()}
      </p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground">
        {text}
      </pre>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="underline"
          onClick={() => void navigator.clipboard.writeText(text)}
        >
          {m.project_docs_room_unsent_copy()}
        </button>
        <button type="button" className="underline" onClick={onDismiss}>
          {m.project_docs_room_unsent_dismiss()}
        </button>
      </div>
    </div>
  )
}

// ArrowUp on the first line goes up into the title, as it would if the
// title were the document's first line.
function toTitle(editor: LexicalEditorType, event: KeyboardEvent) {
  if (event.key !== "ArrowUp" || event.defaultPrevented) return false
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey)
    return false
  const root = editor.getRootElement()
  // An open typeahead menu (slash, mentions) has the arrows.
  if (root === null || root.hasAttribute("aria-controls")) return false
  const first = editor.getEditorState().read(() => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null
    const block = selection.anchor.getNode().getTopLevelElement()
    return block !== null && block.is($getRoot().getFirstChild())
      ? editor.getElementByKey(block.getKey())
      : null
  })
  if (first === null || !caretOnEdgeLine(first, "before")) return false
  const title = root
    .closest("[data-doc-page]")
    ?.querySelector<HTMLInputElement>("[data-doc-title]")
  if (title === null || title === undefined) return false
  title.focus()
  title.setSelectionRange(title.value.length, title.value.length)
  return true
}
