import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $isAttachmentNode,
  type AttachmentNode
} from "@pp/editor-schema/attachments/attachment-node"
import {
  attachmentDownloadSrc,
  attachmentFileFormat,
  type AttachmentDensity
} from "@pp/shared"
import { $getNodeByKey, type NodeKey } from "lexical"
import { useLayoutEffect, useRef, useState } from "react"

import { AttachmentChip } from "../../components/attachment-chip"
import {
  AttachmentFailed,
  AttachmentUnavailable,
  AttachmentUploading
} from "../../components/attachment-status"
import { AttachmentTile } from "../../components/attachment-tile"
import { AttachmentVideo } from "../../components/attachment-video"
import { m } from "../messages"
import { useEditorServices } from "../services"
import { AttachmentImage } from "./attachment-image"
import {
  attachmentFailedLabels,
  attachmentTileLabels,
  attachmentVideoLabels
} from "./attachment-labels"
import { AttachmentSelectable } from "./attachment-selectable"
import { useAttachmentResolves } from "./availability"
import { EditableImage } from "./editable-image"

export const AttachmentView = ({ node }: { node: AttachmentNode }) => {
  const settled = node.__uploadId === undefined && !node.__failed

  if (settled) {
    return (
      <AttachmentSettled
        nodeKey={node.getKey()}
        url={node.__url}
        alt={node.__alt}
        filename={node.__filename}
        kind={node.__kind}
        width={node.__width}
        density={node.__density}
      />
    )
  }

  return (
    <AttachmentSelectable
      nodeKey={node.getKey()}
      deletable={!node.__failed}
      density={node.__density}
    >
      {node.__failed ? (
        <AttachmentFailed
          uploadId={node.__uploadId}
          filename={node.__filename}
          labels={attachmentFailedLabels()}
        />
      ) : (
        <AttachmentUploading
          label={m.editor_attachment_uploading()}
          progress={node.__progress}
          filename={node.__filename}
        />
      )}
    </AttachmentSelectable>
  )
}

function AttachmentSettled({
  nodeKey,
  url,
  alt,
  filename,
  kind,
  width,
  density
}: {
  nodeKey: NodeKey
  url: string
  alt: string
  filename: string
  kind: "image" | "file"
  width: number | null
  density: AttachmentDensity
}) {
  const [editor] = useLexicalComposerContext()
  const { renderPdf } = useEditorServices()
  const [broken, setBroken] = useState(false)
  const [unplayable, setUnplayable] = useState(false)
  const resolves = useAttachmentResolves(url)
  const missing = broken || !resolves
  const morphId = `attachment-${nodeKey}`
  const video =
    kind === "file" &&
    attachmentFileFormat(filename) === "video" &&
    !missing &&
    !unplayable
  const clipRadius = density === "compact" ? 10 : 18

  const focusAfterExpand = useRef(false)
  useLayoutEffect(() => {
    if (density !== "rich" || !focusAfterExpand.current) return
    focusAfterExpand.current = false
    editor
      .getElementByKey(nodeKey)
      ?.querySelector<HTMLElement>("[data-attachment-expanded-actions]")
      ?.focus({ preventScroll: true })
  }, [density, editor, nodeKey])

  const toggleDensity = () =>
    editor.update(() => {
      const node = $getNodeByKey(nodeKey)
      if (!$isAttachmentNode(node)) return
      node.setDensity(node.getDensity() === "compact" ? "rich" : "compact")
    })

  return (
    <AttachmentSelectable
      nodeKey={nodeKey}
      deletable
      density={density}
      clipRadius={video ? clipRadius : undefined}
      image={kind === "image" && !missing}
      onToggleDensity={toggleDensity}
    >
      {missing ? (
        <AttachmentUnavailable
          label={m.editor_attachment_unavailable()}
          variant={density === "compact" ? "inline" : "block"}
        />
      ) : kind === "image" ? (
        <EditableImage
          url={url}
          alt={alt}
          filename={filename}
          onExpand={() => {
            focusAfterExpand.current = density === "compact"
            toggleDensity()
          }}
          onRemove={() => editor.update(() => $getNodeByKey(nodeKey)?.remove())}
        >
          {density === "rich" ? (
            <AttachmentImage
              url={url}
              alt={alt}
              width={width}
              nodeKey={nodeKey}
              onBroken={() => setBroken(true)}
            />
          ) : null}
        </EditableImage>
      ) : density === "compact" ? (
        <AttachmentChip
          url={url}
          alt={alt}
          filename={filename}
          kind={kind}
          morphId={morphId}
          downloadLabel={m.editor_attachment_download()}
          onBroken={() => setBroken(true)}
        />
      ) : video ? (
        <AttachmentVideo
          src={url}
          filename={filename}
          downloadHref={attachmentDownloadSrc(url)}
          labels={attachmentVideoLabels()}
          onUnplayable={() => setUnplayable(true)}
        />
      ) : (
        <AttachmentTile
          url={url}
          alt={alt}
          filename={filename}
          morphId={morphId}
          labels={attachmentTileLabels()}
          renderPdf={renderPdf}
        />
      )}
    </AttachmentSelectable>
  )
}
