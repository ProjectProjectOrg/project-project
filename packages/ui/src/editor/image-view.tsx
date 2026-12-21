import type { ImageNode } from "@pp/editor-schema/image-node"
import { safeUrl } from "@pp/editor-schema/safe-url"

import { ATTACHMENT_IMAGE_CLASS } from "./attachment-image-style"

export const ImageView = ({ node }: { node: ImageNode }) => {
  const { url, alt, title } = node.__image
  return (
    <img
      src={safeUrl(url)}
      alt={alt ?? ""}
      title={title ?? undefined}
      className={ATTACHMENT_IMAGE_CLASS}
      draggable={false}
      loading="lazy"
      decoding="async"
    />
  )
}
