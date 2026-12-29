import { useAtomValue } from "@effect/atom-react"
import type { TicketId, User } from "@pp/shared"
import { AttachFilesButton } from "@pp/ui/attach-files-button"
import { Button } from "@pp/ui/button"
import { CommentComposer as Composer } from "@pp/ui/comment"
import { KbdShortcut } from "@pp/ui/kbd"
import * as Result from "effect/reactivity/AsyncResult"
import type { LexicalEditor } from "lexical"
import { useEffect, useId, useRef, useState } from "react"

import { me } from "@/features/auth/atoms/auth"
import { useCommentAttachments } from "@/features/comments/hooks/useCommentAttachments"
import { useCommentDraft } from "@/features/comments/hooks/useCommentDraft"
import { loadLexicalEditor } from "@/features/editor/components/LexicalEditor"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

const SETTLE_FRAMES = 30

const scrollParent = (element: HTMLElement) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
  return null
}

const keepInView = (element: HTMLElement | null) => {
  const scroller = element === null ? null : scrollParent(element)
  if (element === null || scroller === null) return
  let frames = 0
  const tick = () => {
    const hidden =
      element.getBoundingClientRect().bottom >
      scroller.getBoundingClientRect().bottom
    if (hidden) scroller.scrollTop = scroller.scrollHeight
    if (++frames < SETTLE_FRAMES) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

export function CommentComposer({
  ticketId
}: Readonly<{ ticketId: TicketId }>) {
  const viewer = useAtomValue(me())
  if (!Result.isSuccess(viewer)) return null
  return <ReadyCommentComposer ticketId={ticketId} author={viewer.value} />
}

function ReadyCommentComposer({
  ticketId,
  author
}: Readonly<{ ticketId: TicketId; author: User }>) {
  const { body, setBody, editorKey, focusEditor, submit, rootRef } =
    useCommentDraft({ ticketId, author, onSend: keepInView })
  const { target, editorRef, attach, uploading, setUploading } =
    useCommentAttachments()
  const queuedFiles = useRef<ReadonlyArray<File>>([])
  const send = () => {
    if (!uploading) void submit()
  }

  const [Editor, setEditor] = useState<Awaited<
    ReturnType<typeof loadLexicalEditor>
  > | null>(null)
  const [focusOnLoad, setFocusOnLoad] = useState(false)
  const loading = useRef(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const submitHint = useId()
  const openEditor = () => {
    if (loading.current) return
    loading.current = true
    void loadLexicalEditor()
      .then((loaded) => {
        if (inputRef.current === null) return
        setFocusOnLoad(document.activeElement === inputRef.current)
        setEditor(() => loaded)
      })
      .catch(() => {})
      .finally(() => {
        loading.current = false
      })
  }

  const [editorReady, setEditorReady] = useState(false)
  const onEditor = (editor: LexicalEditor) => {
    editorRef.current = editor
    setEditorReady(true)
  }

  useEffect(() => {
    if (!editorReady || queuedFiles.current.length === 0) return
    if (attach(queuedFiles.current)) queuedFiles.current = []
  })

  const attachFiles = (files: ReadonlyArray<File>) => {
    if (files.length === 0 || attach(files)) return
    queuedFiles.current = files
    openEditor()
  }

  return (
    <Composer
      ref={rootRef}
      attach={
        target.uploadsEnabled && (
          <AttachFilesButton
            label={m.comments_attach_files()}
            onFiles={attachFiles}
          />
        )
      }
      submit={
        <Button size="sm" onClick={send} disabled={!body.trim() || uploading}>
          {m.comments_composer_submit()}
          <KbdShortcut size="sm" keys="mod+enter" keyLabels={keyLabels()} />
        </Button>
      }
    >
      {Editor === null ? (
        <>
          <textarea
            ref={inputRef}
            rows={1}
            value={body}
            aria-label={m.comments_composer_placeholder()}
            aria-describedby={submitHint}
            placeholder={m.comments_composer_placeholder()}
            className="block min-h-6 w-full resize-none bg-transparent text-body outline-none placeholder:text-muted-foreground"
            onFocus={openEditor}
            onChange={(event) => setBody(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey))
                return
              event.preventDefault()
              send()
            }}
          />
          <span id={submitHint} className="sr-only">
            {m.editor_submit_hint()}
          </span>
        </>
      ) : (
        <Editor
          key={editorKey}
          markdown={body}
          onDraftChange={setBody}
          onSubmit={send}
          placeholder={m.comments_composer_placeholder()}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus follows the click that opened the composer or loaded the editor
          autoFocus={focusOnLoad || focusEditor}
          attachments={target}
          editorRef={onEditor}
          onUploadsPendingChange={setUploading}
          compact
        />
      )}
    </Composer>
  )
}
