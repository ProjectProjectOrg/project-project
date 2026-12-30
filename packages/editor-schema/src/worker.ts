import { DocRoomEditorRequest } from "@pp/shared"
import * as Schema from "effect/Schema"

import { editDoc, readDoc, seedDoc } from "./headless"

const decodeRequest = Schema.decodeUnknownSync(DocRoomEditorRequest)

const run = (request: typeof DocRoomEditorRequest.Type) => {
  switch (request.op) {
    case "seed":
      return seedDoc(request.markdown)
    case "read":
      return readDoc(request.state)
    case "edit":
      return editDoc(request.state, request.markdown, request.author)
    default:
      return request satisfies never
  }
}

globalThis.addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = decodeRequest(event.data)
  try {
    postMessage({ id: request.id, ok: true, value: run(request) })
  } catch (error) {
    postMessage({ id: request.id, ok: false, error: String(error) })
  }
})
