import { Tool } from "effect/ai"
import * as Hash from "effect/Hash"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import * as Schema from "effect/Schema"

import { Tools } from "./Tools"

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json))
const decodeJson = Schema.decodeUnknownSync(Schema.Json)

const fingerprint = (value: Schema.Json) =>
  (Hash.string(encodeJson(value)) >>> 0).toString(16).padStart(8, "0")

const isJsonObject = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value)

export const withoutDescriptions: (schema: Schema.Json) => Schema.Json = (
  schema
) =>
  Array.isArray(schema)
    ? schema.map(withoutDescriptions)
    : isJsonObject(schema)
      ? Object.fromEntries(
          Object.entries(schema).flatMap(([key, value]) =>
            key === "description" ? [] : [[key, withoutDescriptions(value)]]
          )
        )
      : schema

export const toolInputVersions = Record.map(Tools.tools, (tool) =>
  fingerprint(withoutDescriptions(decodeJson(Tool.getJsonSchema(tool))))
)

export const catalogVersion = fingerprint(toolInputVersions)
