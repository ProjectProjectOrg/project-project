import { useAtomValue } from "@effect/atom-react"
import type { CommentId, TicketId, User } from "@pp/shared"
import { AttachFilesButton } from "@pp/ui/attach-files-button"
import { Button } from "@pp/ui/button"
import { CommentReplyBox } from "@pp/ui/comment"
import { KbdShortcut } from "@pp/ui/kbd"
import { MemberAvatar } from "@pp/ui/member-avatar"
import * as DateTime from "effect/DateTime"
import * as Result from "effect/reactivity/AsyncResult"
import { useRef, useState, type FocusEvent } from "react"

import { me } from "@/features/auth/atoms/auth"
import { useCommentAttachments } from "@/features/comments/hooks/useCommentAttachments"
import { useCommentDraft } from "@/features/comments/hooks/useCommentDraft"
import { LexicalEditor } from "@/features/editor/components/LexicalEditor"
import { TimelineTime } from "@/features/tickets/components/TimelineTime"
import { keyLabels } from "@/lib/keyLabels"
import { m } from "@/paraglide/messages"

type ReplyProps = Readonly<{
  ticketId: TicketId
  replyTo: CommentId
  // Leaving the box empty closes it again.
  onClose: () => void
  onSent: () => void
}>

export function ReplyComposer(props: ReplyProps) {
  const viewer = useAtomValue(me())
  if (!Result.isSuccess(viewer)) return null
  return <ReadyReplyComposer {...props} author={viewer.value} />
}

function ReadyReplyComposer({
  ticketId,
  replyTo,
  onClose,
  onSent,
  author
}: ReplyProps & Readonly<{ author: User }>) {
  const { body, setBody, editorKey, submit, rootRef } = useCommentDraft({
    ticketId,
    author,
    replyTo,
    onSend: onSent
  })
  const [openedAt] = useState(() => DateTime.toDate(DateTime.nowUnsafe()))
  const { target, editorRef, attach, uploading, setUploading } =
    useCommentAttachments()
  const picking = useRef(false)
  const ready = body.trim() !== ""
  const send = () => {
    if (!uploading) void submit()
  }

  const closeWhenEmpty = (event: FocusEvent<HTMLDivElement>) => {
    const leaving = !event.currentTarget.contains(event.relatedTarget)
    if (leaving && !ready && !uploading && !picking.current) onClose()
  }

  return (
    <CommentReplyBox
      ref={rootRef}
      onBlur={closeWhenEmpty}
      mark={<MemberAvatar member={author} size={20} />}
      author={author.name || author.email}
      time={<TimelineTime at={openedAt} />}
      attach={
        target.uploadsEnabled && (
          <AttachFilesButton
            label={m.comments_attach_files()}
            onOpen={() => {
              picking.current = true
            }}
            onFiles={(files) => {
              picking.current = false
              attach(files)
            }}
          />
        )
      }
      submit={
        <Button size="sm" onClick={send} disabled={!ready || uploading}>
          {m.comments_reply_submit()}
          <KbdShortcut size="sm" keys="mod+enter" keyLabels={keyLabels()} />
        </Button>
      }
    >
      <LexicalEditor
        key={editorKey}
        markdown={body}
        onDraftChange={setBody}
        onSubmit={send}
        placeholder={m.comments_reply_placeholder()}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- focus follows the click on Reply that opened the box
        autoFocus={editorKey === 0}
        attachments={target}
        editorRef={editorRef}
        onUploadsPendingChange={setUploading}
        compact
      />
    </CommentReplyBox>
  )
}
