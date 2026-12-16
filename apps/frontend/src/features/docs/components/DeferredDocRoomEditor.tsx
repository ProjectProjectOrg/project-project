import { deferredComponent } from "@/lib/deferredComponent"

export const { Component: DocRoomEditor } = deferredComponent(() =>
  import("./DocRoomEditor").then((mod) => mod.DocRoomEditor)
)
