import * as SidebarPins from "@pp/server-core/pins/SidebarPins"
import { AppApi } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import { dieOnMarkdown } from "../http/dieOnMarkdown"

export const SidebarPinsHandlerLive = HttpApiBuilder.group(
  AppApi,
  "sidebarPins",
  (handlers) =>
    handlers
      .handle("list", () =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) => pins.list())
      )
      .handle("pin", ({ payload }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.pin(payload)
        ).pipe(dieOnMarkdown)
      )
      .handle("createView", ({ payload }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.createView(payload)
        )
      )
      .handle("updateView", ({ params, payload }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.updateView(params.id, payload)
        )
      )
      .handle("reorder", ({ params, payload }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.reorder(params.kind, params.ref, payload.orderKey)
        ).pipe(dieOnMarkdown)
      )
      .handle("unpin", ({ params }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.unpin(params.kind, params.ref)
        )
      )
      .handle("pinDoc", ({ params }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.pinDoc(params.id)
        )
      )
      .handle("unpinDoc", ({ params }) =>
        Effect.flatMap(SidebarPins.SidebarPins, (pins) =>
          pins.unpinDoc(params.id)
        )
      )
)
