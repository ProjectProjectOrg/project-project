import { getExtensionDependencyFromEditor } from "@lexical/extension"
import { createYDoc, YCollabExtension } from "@lexical/y"
import { DOC_SCHEMA_VERSION } from "@pp/editor-schema/doc-nodes"
import type { DocRoomSnapshot } from "@pp/shared"
import { LexicalEditor } from "@pp/ui/editor/lexical-editor"
import { $selectDocumentEnd } from "@pp/ui/editor/line-after"
import { MAKE_TICKET_COMMAND } from "@pp/ui/editor/make-ticket"
import { useHotkey } from "@tanstack/react-hotkeys"
import { $getRoot, type LexicalEditor as LexicalEditorType } from "lexical"
import {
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

export function DocRoomEditor({
  url,
  created,
  initialRoom,
  userId,
  members,
  canEdit,
  onEdit,
  onHere,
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
  makeTicket: ComponentProps<typeof LexicalEditor>["makeTicket"]
  attachments: ComponentProps<typeof LexicalEditor>["attachments"]
}>) {
  const [mount, setMount] = useState(0)
  const [unsent, setUnsent] = useState<string | null>(null)
  return (
    <>
      {unsent === null ? null : (
        <UnsentEdits text={unsent} onDismiss={() => setUnsent(null)} />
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
        makeTicket={makeTicket}
        attachments={attachments}
        onReload={(text) => {
          if (text !== null) setUnsent(text)
          setMount((count) => count + 1)
        }}
        onSynced={(text) =>
          setUnsent((current) => (current === text ? null : current))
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
  makeTicket,
  attachments,
  onReload,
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
  makeTicket: ComponentProps<typeof LexicalEditor>["makeTicket"]
  attachments: ComponentProps<typeof LexicalEditor>["attachments"]
  onReload: (unsent: string | null) => void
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
        onReload: reload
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
    <div
      ref={body}
      data-doc-body
      data-native-menu
      className="relative flex min-w-0 flex-1 flex-col py-2"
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
        editorRef={setEditor}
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
  onDismiss
}: Readonly<{ text: string; onDismiss: () => void }>) {
  return (
    <div className="mb-3 rounded-lg border p-3 text-caption">
      <p className="mb-2">{m.project_docs_room_unsent()}</p>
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
