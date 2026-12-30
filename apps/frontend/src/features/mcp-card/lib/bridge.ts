import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | Readonly<{ [key: string]: Json }>

export type Params = Readonly<{ [key: string]: Json }>

export type Decode<A> = ReturnType<
  typeof Schema.decodeUnknownOption<Schema.ConstraintDecoder<A>>
>

const Message = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  method: Schema.optional(Schema.String),
  params: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ message: Schema.String }))
})

type Message = typeof Message.Type

const decodeMessage = Schema.decodeUnknownOption(Message)

const pending = new Map<
  NonNullable<Message["id"]>,
  (message: Message) => void
>()
const handlers = new Map<string, (message: Message) => void>()
let nextId = 1

const post = (message: Message) => window.parent.postMessage(message, "*")

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return
  const decoded = decodeMessage(event.data)
  if (Option.isNone(decoded)) return
  const message = decoded.value
  if (message.method !== undefined) {
    if (message.id !== undefined)
      post({ jsonrpc: "2.0", id: message.id, result: {} })
    handlers.get(message.method)?.(message)
    return
  }
  if (message.id === undefined) return
  pending.get(message.id)?.(message)
  pending.delete(message.id)
})

export const request = <A>(
  method: string,
  params: Params,
  decode: Decode<A>
) => {
  const id = nextId++
  return new Promise<Option.Option<A>>((resolve) => {
    pending.set(id, (message) =>
      resolve(
        message.error === undefined ? decode(message.result) : Option.none()
      )
    )
    post({ jsonrpc: "2.0", id, method, params })
  })
}

export const notify = (method: string, params: Params) =>
  post({ jsonrpc: "2.0", method, params })

export const onNotification = <A>(
  method: string,
  decode: Decode<A>,
  handler: (value: A) => void
) => {
  handlers.set(method, (message) => Option.map(decode(message.params), handler))
}
