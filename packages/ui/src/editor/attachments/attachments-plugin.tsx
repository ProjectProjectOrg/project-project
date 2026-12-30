import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  AttachmentNode,
  $createAttachmentNode,
  $isAttachmentNode
} from "@pp/editor-schema/attachments/attachment-node"
import {
  type AttachmentDensity,
  attachmentMaxBytes,
  attachmentUploadContentType,
  attachmentSrc,
  attachmentViewParams,
  isAllowedAttachmentContentType,
  isRasterImageContentType
} from "@pp/shared"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import {
  $createTextNode,
  $getSelection,
  $insertNodes,
  $isParagraphNode,
  $isRangeSelection,
  $nodesOfType,
  COMMAND_PRIORITY_LOW,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  PASTE_COMMAND
} from "lexical"
import { useCallback, useEffect, useRef, useState } from "react"

import { useMountedRef } from "../../hooks/useMountedRef"
import { m } from "../messages"
import {
  useEditorServices,
  type UploadAttachment,
  type UploadTarget
} from "../services"
import { PastedPart, splitPastedAttachments } from "./pasted-attachments"
import { staleUploadIds } from "./stale-uploads"
import { UPLOAD_FILES_COMMAND } from "./upload-files-command"

export type AttachmentsPluginProps = UploadTarget &
  Readonly<{ density: AttachmentDensity }>

export function AttachmentsPlugin({
  density,
  ...target
}: AttachmentsPluginProps) {
  const { AttachmentUpload } = useEditorServices()
  return (
    <AttachmentUpload target={target}>
      {(upload) => <AttachmentCommands upload={upload} density={density} />}
    </AttachmentUpload>
  )
}

// A caret right after a file tile is drawn as tall as the tile, half hidden by its edge.
function $breakAfterFileTile() {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return
  const { anchor } = selection
  if (anchor.type !== "element") return
  const parent = anchor.getNode()
  if (!$isParagraphNode(parent)) return
  const last = parent.getLastChild()
  if (anchor.offset !== parent.getChildrenSize()) return
  if (!$isAttachmentNode(last) || last.getKind() === "image") return
  selection.insertParagraph()
}

export function PendingUploadsPlugin({
  onChange
}: Readonly<{ onChange: (pending: boolean) => void }>) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    let last = false
    return editor.registerUpdateListener(({ editorState }) => {
      const pending = editorState.read(() =>
        $nodesOfType(AttachmentNode).some(
          (node) => node.getUploadId() !== undefined
        )
      )
      if (pending === last) return
      last = pending
      onChange(pending)
    })
  }, [editor, onChange])
  return null
}

function AttachmentCommands({
  upload,
  density
}: Readonly<{ upload: UploadAttachment; density: AttachmentDensity }>) {
  const [editor] = useLexicalComposerContext()
  const [rejection, setRejection] = useState<string | null>(null)
  const pendingFiles = useRef(new Map<string, File>())
  const inFlight = useRef(new Map<string, AbortController>())
  const mounted = useMountedRef()

  const withNode = useCallback(
    (uploadId: string, apply: (node: AttachmentNode) => void) => {
      if (!mounted.current) return
      editor.update(() => {
        for (const node of $nodesOfType(AttachmentNode)) {
          if (node.getUploadId() === uploadId) {
            apply(node)
            return
          }
        }
      })
    },
    [editor, mounted]
  )

  const abortUpload = useCallback((uploadId: string) => {
    inFlight.current.get(uploadId)?.abort()
    inFlight.current.delete(uploadId)
  }, [])

  const startUpload = useCallback(
    (uploadId: string, file: File) => {
      abortUpload(uploadId)
      const controller = new AbortController()
      inFlight.current.set(uploadId, controller)
      void upload({
        file,
        signal: controller.signal,
        onProgress: (fraction) => {
          withNode(uploadId, (node) => node.setProgress(fraction))
        }
      }).then((exit) => {
        inFlight.current.delete(uploadId)
        if (controller.signal.aborted) return
        if (!mounted.current) return
        if (Exit.isFailure(exit)) {
          Effect.runFork(
            Effect.logError(
              "[AttachmentsPlugin] upload failed",
              Cause.squash(exit.cause)
            )
          )
          withNode(uploadId, (node) => node.setFailed(true))
          return
        }
        const url = exit.value.url
        withNode(uploadId, (node) => node.setCommitted(url))
        pendingFiles.current.delete(uploadId)
      })
    },
    [upload, withNode, mounted, abortUpload]
  )

  const handleFiles = useCallback(
    (files: FileList | ReadonlyArray<File>) => {
      const list = Array.from(files)
      if (list.length === 0) return
      setRejection(null)
      let inserted = false
      for (const file of list) {
        const contentType = attachmentUploadContentType(file.name, file.type)
        if (!isAllowedAttachmentContentType(contentType)) {
          setRejection(m.editor_attachment_type_rejected())
          continue
        }
        const maxBytes = attachmentMaxBytes(contentType)
        if (file.size > maxBytes) {
          setRejection(
            m.editor_attachment_too_large({
              limit: Math.round(maxBytes / (1024 * 1024))
            })
          )
          continue
        }
        // @effect-diagnostics-next-line cryptoRandomUUID:off
        const uploadId = crypto.randomUUID()
        pendingFiles.current.set(uploadId, file)
        editor.update(() => {
          $insertNodes([
            $createAttachmentNode({
              url: "",
              alt: file.name,
              filename: file.name,
              kind: isRasterImageContentType(contentType) ? "image" : "file",
              uploadId,
              progress: 0,
              density
            })
          ])
        })
        inserted = true
        startUpload(uploadId, file)
      }
      if (inserted) editor.update($breakAfterFileTile)
    },
    [editor, startUpload, density]
  )

  useEffect(() => {
    const unregisterPaste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        if (!(event instanceof ClipboardEvent)) return false

        const files = event.clipboardData?.files
        if (files && files.length > 0) {
          event.preventDefault()
          handleFiles(files)
          return true
        }

        const text = event.clipboardData?.getData("text/plain")
        const parts = text ? splitPastedAttachments(text) : null
        if (!parts) return false

        event.preventDefault()
        editor.update(() => {
          $insertNodes(
            parts.map(
              PastedPart.$match({
                text: ({ value }) => $createTextNode(value),
                attachment: ({ url, alt, kind }) =>
                  $createAttachmentNode({
                    url: attachmentSrc(url),
                    alt,
                    filename: alt,
                    kind,
                    ...attachmentViewParams(url)
                  })
              })
            )
          )
        })
        return true
      },
      COMMAND_PRIORITY_LOW
    )

    const unregisterDragover = editor.registerCommand(
      DRAGOVER_COMMAND,
      (event) => {
        const items = event.dataTransfer?.items
        if (!items) return false
        const hasFile = Array.from(items).some((item) => item.kind === "file")
        if (!hasFile) return false
        event.preventDefault()
        return true
      },
      COMMAND_PRIORITY_LOW
    )

    const unregisterDrop = editor.registerCommand(
      DROP_COMMAND,
      (event) => {
        const files = event.dataTransfer?.files
        if (!files || files.length === 0) return false
        event.preventDefault()
        handleFiles(files)
        return true
      },
      COMMAND_PRIORITY_LOW
    )

    const unregisterUpload = editor.registerCommand(
      UPLOAD_FILES_COMMAND,
      (files) => {
        handleFiles(files)
        return true
      },
      COMMAND_PRIORITY_LOW
    )

    return () => {
      unregisterPaste()
      unregisterDragover()
      unregisterDrop()
      unregisterUpload()
    }
  }, [editor, handleFiles])

  useEffect(
    () =>
      editor.registerRootListener((rootElement) => {
        if (rootElement === null) return undefined
        const onClick = (event: MouseEvent) => {
          const target = event.target
          if (!(target instanceof Element)) return
          const button = target.closest<HTMLElement>("[data-attachment-action]")
          if (!button || !rootElement.contains(button)) return
          const uploadId = button.getAttribute("data-attachment-upload-id")
          if (!uploadId) return
          event.preventDefault()
          event.stopPropagation()
          if (button.getAttribute("data-attachment-action") === "remove") {
            abortUpload(uploadId)
            pendingFiles.current.delete(uploadId)
            withNode(uploadId, (node) => node.remove())
            return
          }
          const file = pendingFiles.current.get(uploadId)
          if (!file) return
          withNode(uploadId, (node) => {
            node.setFailed(false)
            node.setProgress(0)
          })
          startUpload(uploadId, file)
        }
        rootElement.addEventListener("click", onClick, true)
        return () => {
          rootElement.removeEventListener("click", onClick, true)
        }
      }),
    [editor, startUpload, withNode, abortUpload]
  )

  useEffect(
    () =>
      editor.registerUpdateListener(() => {
        if (inFlight.current.size === 0) return
        const live = new Set<string>()
        editor.getEditorState().read(() => {
          for (const node of $nodesOfType(AttachmentNode)) {
            const uploadId = node.getUploadId()
            if (uploadId !== undefined) live.add(uploadId)
          }
        })
        for (const uploadId of staleUploadIds(inFlight.current.keys(), live)) {
          abortUpload(uploadId)
          pendingFiles.current.delete(uploadId)
        }
      }),
    [editor, abortUpload]
  )

  useEffect(() => {
    const controllers = inFlight.current
    const files = pendingFiles.current
    return () => {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
      files.clear()
    }
  }, [])

  if (rejection === null) return null

  return (
    <span className="mt-1 block text-caption text-destructive">
      {rejection}
    </span>
  )
}
