import type { SearchSerializer } from "@tanstack/react-router"
import * as UrlParams from "effect/http/UrlParams"
import * as Schema from "effect/Schema"

const FlatSearch = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String), Schema.Undefined])
)
const decodeFlatSearch = Schema.decodeUnknownSync(FlatSearch)

export function parseSearch(search: string) {
  return UrlParams.toReadonlyRecord(
    UrlParams.fromInput(new URLSearchParams(search))
  )
}

export const stringifySearch: SearchSerializer = (search) => {
  const query = UrlParams.toString(decodeFlatSearch(search))
  return query === "" ? "" : `?${query}`
}
