import type { Db } from "@pp/db"
import { attachmentIndex } from "@pp/db/schema"
import { isRasterImageContentType, NotFound } from "@pp/shared"
import type { ProjectIconImage } from "@pp/shared"
import { and, eq } from "drizzle-orm"
import * as Effect from "effect/Effect"

import { setReferences } from "../attachments/references"

export const iconImageSlots = (iconImage: ProjectIconImage | null) => ({
  icon: iconImage?.type === "sticker" ? iconImage.renderedAttachmentId : null,
  iconSource: iconImage?.sourceAttachmentId ?? null
})

export const replaceProjectImageReference = Effect.fn(
  "replaceProjectImageReference"
)(function* (
  db: Db["Service"],
  input: Readonly<{
    organizationId: string
    projectId: string
    slot: string
    attachmentId: string | null
  }>
) {
  if (input.attachmentId !== null) {
    const [attachment] = yield* db
      .select()
      .from(attachmentIndex)
      .where(
        and(
          eq(attachmentIndex.id, input.attachmentId),
          eq(attachmentIndex.projectId, input.projectId)
        )
      )
      .for("update")
      .pipe(Effect.orDie)
    if (
      !attachment ||
      attachment.status === "pending" ||
      !isRasterImageContentType(attachment.contentType)
    )
      return yield* new NotFound()
  }
  return yield* setReferences(
    db,
    input,
    { kind: "project_image", id: input.slot },
    input.attachmentId === null ? [] : [input.attachmentId]
  )
})
