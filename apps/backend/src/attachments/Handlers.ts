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
      .handle("prepare", ({ payload }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.prepare(payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("commit", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.commit(params.attachmentId)
        ).pipe(dieOnMarkdown)
      )
      .handle("prepareForDoc", ({ payload }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.prepareForDoc(payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("commitForDoc", ({ params }) =>
        Effect.flatMap(Attachments.Attachments, (attachments) =>
          attachments.commitForDoc(params.attachmentId)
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
)
