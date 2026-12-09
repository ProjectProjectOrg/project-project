import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"

import { querySourceOf } from "./query"

export const SNAPSHOT_STORAGE_KEY = "pp:shown-queries"
export const SNAPSHOT_SIZE_LIMIT = 2_000_000

const EncodedResult = Schema.Record(Schema.String, Schema.Unknown)

const Snapshot = Schema.Struct({
  user: Schema.String,
  build: Schema.String,
  queries: Schema.Array(Schema.Tuple([Schema.String, EncodedResult]))
})

export type Snapshot = typeof Snapshot.Type

const decodeSnapshot = Schema.decodeUnknownOption(
  Schema.fromJsonString(Snapshot)
)

const confirmedEntry = (node: AtomRegistry.Node<unknown>) => {
  const source = querySourceOf(node.atom)
  if (source === undefined || !Atom.isSerializable(source)) return null
  const value = node.value()
  if (!AsyncResult.isAsyncResult(value) || !AsyncResult.isSuccess(value))
    return null
  const { key, encode } = source[Atom.SerializableTypeId]
  try {
    return `[${JSON.stringify(key)},${JSON.stringify(encode(AsyncResult.success(value.value)))}]`
  } catch {
    return null
  }
}

export const shownQueries = (registry: AtomRegistry.AtomRegistry) => {
  const shown: Array<string> = []
  registry.getNodes().forEach((node) => {
    if (node.canBeRemoved || node.currentState() !== "valid") return
    const entry = confirmedEntry(node)
    if (entry !== null) shown.push(entry)
  })
  const kept: Array<string> = []
  let size = 0
  for (const entry of shown.toSorted((a, b) => a.length - b.length)) {
    size += entry.length
    if (size > SNAPSHOT_SIZE_LIMIT) break
    kept.push(entry)
  }
  return `[${kept.join(",")}]`
}

export const restoreQueries = (
  registry: AtomRegistry.AtomRegistry,
  queries: Snapshot["queries"]
) => {
  for (const [key, encoded] of queries)
    registry.setSerializable(key, { ...encoded, timestamp: 0 })
}

export const clearSnapshot = () => {
  try {
    localStorage.removeItem(SNAPSHOT_STORAGE_KEY)
  } catch {
    return
  }
}

export const saveSnapshot = (user: string, build: string, queries: string) => {
  try {
    localStorage.setItem(
      SNAPSHOT_STORAGE_KEY,
      `{"user":${JSON.stringify(user)},"build":${JSON.stringify(build)},"queries":${queries}}`
    )
  } catch {
    clearSnapshot()
  }
}

export const readSnapshot = (build: string, viewer: string | null) => {
  let stored: string | null = null
  try {
    stored = localStorage.getItem(SNAPSHOT_STORAGE_KEY)
  } catch {
    return null
  }
  if (stored === null) return null
  const snapshot = Option.getOrNull(decodeSnapshot(stored))
  if (snapshot?.build === build && snapshot.user === viewer) return snapshot
  clearSnapshot()
  return null
}
