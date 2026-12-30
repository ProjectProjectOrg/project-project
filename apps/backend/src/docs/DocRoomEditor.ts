import { DocRoomEditor } from "@pp/core/docs/rooms/DocRooms"
import { DocRoomEditorResponse } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"

const WORKER = "@pp/editor-schema/worker"

type Response = typeof DocRoomEditorResponse.Type
type Request =
  | Readonly<{ op: "seed"; markdown: string }>
  | Readonly<{ op: "read"; state: Uint8Array }>
  | Readonly<{
      op: "edit"
      state: Uint8Array
      markdown: string
      author: string
    }>

const decodeResponse = Schema.decodeUnknownSync(DocRoomEditorResponse)

const bytes = (value: Uint8Array | string | null) =>
  value instanceof Uint8Array
    ? Effect.succeed(value)
    : Effect.die(new Error("[DocRoomEditor] expected a state"))

const exit = (reason: string) => {
  Effect.runSync(Effect.logError(`[DocRoomEditor] worker ${reason}`))
  process.exit(1)
}

const make = Effect.gen(function* () {
  const worker = yield* Effect.acquireRelease(
    Effect.sync(() => new Worker(import.meta.resolve(WORKER))),
    (worker) => Effect.sync(() => worker.terminate())
  )
  const pending = new Map<number, (response: Response) => void>()
  let next = 0
  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const response = decodeResponse(event.data)
    pending.get(response.id)?.(response)
    pending.delete(response.id)
  })
  worker.addEventListener("error", (event) => exit(`failed: ${event.message}`))
  worker.addEventListener("messageerror", () =>
    exit("sent an unreadable message")
  )

  const call = (request: Request) =>
    Effect.callback<Response>((resume) => {
      const id = next++
      pending.set(id, (response) => resume(Effect.succeed(response)))
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a Worker is not a window: its postMessage takes no target origin
      worker.postMessage({ ...request, id })
    }).pipe(
      Effect.flatMap((response) =>
        response.ok
          ? Effect.succeed(response.value)
          : Effect.die(new Error(`[DocRoomEditor] ${response.error}`))
      )
    )

  return DocRoomEditor.of({
    seed: (markdown) =>
      call({ op: "seed", markdown }).pipe(Effect.flatMap(bytes)),
    read: (state) =>
      call({ op: "read", state }).pipe(
        Effect.flatMap((value) =>
          Predicate.isString(value)
            ? Effect.succeed(value)
            : Effect.die(new Error("[DocRoomEditor] expected markdown"))
        )
      ),
    edit: (state, markdown, author) =>
      call({ op: "edit", state, markdown, author }).pipe(
        Effect.flatMap((value) =>
          value === null ? Effect.succeed(null) : bytes(value)
        )
      )
  })
})

export const DocRoomEditorLive = Layer.effect(DocRoomEditor, make)
