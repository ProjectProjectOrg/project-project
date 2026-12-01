import * as Attachments from "@pp/server-core/attachments/Attachments"
import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const AttachmentsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "attachments",
  (handlers) =>
    handlers
      .handle("prepareProject", ({ payload }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.prepare(Attachments.UploadOwner.ProjectImage(), payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("commitProject", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.commit(
            Attachments.UploadOwner.ProjectImage(),
            params.attachmentId
          )
        ).pipe(dieOnMarkdown)
      )
      .handle("prepareDraft", ({ payload }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.prepare(Attachments.UploadOwner.Draft(), payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("commitDraft", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.commit(
            Attachments.UploadOwner.Draft(),
            params.attachmentId
          )
        ).pipe(dieOnMarkdown)
      )
      .handle("prepare", ({ params, payload }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.prepare(
            Attachments.UploadOwner.Ticket({ ticketId: params.id }),
            payload
          )
        ).pipe(dieOnMarkdown)
      )
      .handle("list", ({ query }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.listForOrg(query)
        )
      )
      .handle("summary", () =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.summarizeForOrg()
        )
      )
      .handle("remove", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.deleteForOrg(params.attachmentId)
        )
      )
      .handle("commit", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.commit(
            Attachments.UploadOwner.Ticket({ ticketId: params.id }),
            params.attachmentId
          )
        ).pipe(dieOnMarkdown)
      )
)
