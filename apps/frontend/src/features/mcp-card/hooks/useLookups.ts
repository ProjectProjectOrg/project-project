import { Member, ProjectStatus } from "@pp/shared"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { useEffect, useState } from "react"

import type { Decode } from "../lib/bridge"
import { type ToolResult, toolOutcome } from "../lib/toolResult"
import { callTool, type Scope } from "./useToolCall"

const decodeStatuses = Schema.decodeUnknownOption(
  Schema.Struct({ statuses: Schema.Array(ProjectStatus) })
)

const decodeMembers = Schema.decodeUnknownOption(
  Schema.Struct({ items: Schema.Array(Member) })
)

export type Lookups = Readonly<{
  statuses: ReadonlyArray<ProjectStatus>
  members: ReadonlyArray<Member>
}>

const EMPTY: Lookups = { statuses: [], members: [] }

const success = <A>(result: Option.Option<ToolResult>, decode: Decode<A>) =>
  Option.flatMap(result, (value) =>
    Result.getSuccess(toolOutcome(value, decode))
  )

export const useLookups = (scope: Scope | null) => {
  const [lookups, setLookups] = useState<Lookups>(EMPTY)
  const orgSlug = scope?.orgSlug
  const projectSlug = scope?.projectSlug
  useEffect(() => {
    if (orgSlug === undefined || projectSlug === undefined) return
    const args = { orgSlug, projectSlug }
    void Promise.all([
      callTool("list_statuses", args),
      callTool("list_members", { ...args, limit: 200 })
    ]).then(([statuses, members]) =>
      setLookups({
        statuses: success(statuses, decodeStatuses).pipe(
          Option.match({ onNone: () => [], onSome: (value) => value.statuses })
        ),
        members: success(members, decodeMembers).pipe(
          Option.match({ onNone: () => [], onSome: (value) => value.items })
        )
      })
    )
  }, [orgSlug, projectSlug])
  return lookups
}
