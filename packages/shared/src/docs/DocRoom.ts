import * as Schema from "effect/Schema"

export const DocRoomFrame = { sync: 0, awareness: 1, control: 2 } as const

export const DOC_ROOM_MESSAGE_MAX_BYTES = 16 * 1024 * 1024

export const DocRoomSnapshot = Schema.Struct({
  state: Schema.Uint8ArrayFromBase64,
  generation: Schema.String
})
export type DocRoomSnapshot = typeof DocRoomSnapshot.Type

export const DocRoomHandshake = Schema.Struct({
  v: Schema.Literal(1),
  generation: Schema.NullOr(Schema.String),
  material: Schema.Boolean,
  layouts: Schema.Tuple([Schema.Number, Schema.Number]),
  seed: Schema.Number,
  features: Schema.optional(Schema.Array(Schema.String))
})

export const DocRoomClientControl = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal("handshake"),
      handshake: Schema.NullOr(Schema.Unknown)
    }),
    Schema.Struct({
      type: Schema.Literal("handoff"),
      text: Schema.String,
      state: Schema.Uint8ArrayFromBase64
    })
  ])
)

export const DocRoomVerdict = Schema.Literals([
  "admit",
  "bootstrap",
  "stale",
  "refuse-layout",
  "legacy"
])

export const DocRoomServerControl = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal("verdict"),
      verdict: DocRoomVerdict,
      generation: Schema.String,
      canWrite: Schema.Boolean
    }),
    Schema.Struct({ type: Schema.Literal("handoff-stored") }),
    Schema.Struct({ type: Schema.Literal("reload") }),
    Schema.Struct({ type: Schema.Literal("doc-full") }),
    Schema.Struct({ type: Schema.Literal("deleted") })
  ])
)

export const DocRoomEditorRequest = Schema.Union([
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("seed"),
    markdown: Schema.String
  }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("read"),
    state: Schema.Uint8Array
  }),
  Schema.Struct({
    id: Schema.Number,
    op: Schema.Literal("edit"),
    state: Schema.Uint8Array,
    markdown: Schema.String,
    author: Schema.String
  })
])

export const DocRoomEditorResponse = Schema.Union([
  Schema.Struct({
    id: Schema.Number,
    ok: Schema.Literal(true),
    value: Schema.Union([Schema.Uint8Array, Schema.String, Schema.Null])
  }),
  Schema.Struct({
    id: Schema.Number,
    ok: Schema.Literal(false),
    error: Schema.String
  })
])
