import { deferredComponent } from "@/lib/deferredComponent"

export const { Component: DocRoomEditor, preload: preloadDocRoomEditor } =
  deferredComponent(() =>
    import("./DocRoomEditor").then((mod) => mod.DocRoomEditor)
  )
