import * as Views from "@pp/server-core/views/Views"
import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const ViewsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "views",
  (handlers) =>
    handlers
      .handle("list", () =>
        Effect.flatMap(Views.Views, (views) => views.list()).pipe(dieOnMarkdown)
      )
      .handle("create", ({ payload }) =>
        Effect.flatMap(Views.Views, (views) => views.create(payload)).pipe(
          dieOnMarkdown
        )
      )
      .handle("update", ({ params, payload }) =>
        Effect.flatMap(Views.Views, (views) =>
          views.update(params.key, payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("reorder", ({ params, payload }) =>
        Effect.flatMap(Views.Views, (views) =>
          views.reorder(params.key, payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("remove", ({ params }) =>
        Effect.flatMap(Views.Views, (views) => views.remove(params.key)).pipe(
          dieOnMarkdown
        )
      )
)
