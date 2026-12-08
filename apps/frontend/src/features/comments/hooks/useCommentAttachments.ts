import { useAtomValue } from "@effect/atom-react"
import { UPLOAD_FILES_COMMAND } from "@pp/ui/editor/attachments/upload-files-command"
import type { AttachmentsTarget } from "@pp/ui/editor/editor-transformers"
import * as Result from "effect/reactivity/AsyncResult"
import type { LexicalEditor } from "lexical"
import { useRef, useState } from "react"

import { orgStorage, storageRequest } from "@/features/projects/atoms/storage"
import { useProjectRoute } from "@/features/projects/hooks/useProject"

export function useCommentAttachments() {
  const { orgSlug, slug } = useProjectRoute()
  const storage = useAtomValue(orgStorage(storageRequest(orgSlug)))
  const editorRef = useRef<LexicalEditor | null>(null)
  const [uploading, setUploading] = useState(false)
  const target = {
    orgSlug,
    slug,
    ticketId: null,
    uploadsEnabled:
      Result.isSuccess(storage) && storage.value.status === "active",
    density: "compact"
  } satisfies AttachmentsTarget

  const attach = (files: ReadonlyArray<File>) =>
    files.length > 0 &&
    (editorRef.current?.dispatchCommand(UPLOAD_FILES_COMMAND, files) ?? false)

  return { target, editorRef, attach, uploading, setUploading }
}
