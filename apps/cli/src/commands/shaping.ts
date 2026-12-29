import {
  DocSpaceKind,
  GroupKind,
  NATURAL_SORT_DIR,
  SortDir,
  SortKey,
  type ToolName
} from "@pp/shared"
import { Flag } from "effect/cli"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"

import {
  presentDoc,
  presentDocHits,
  presentDocSpaces,
  presentDocTree
} from "../output/docs"
import type { ProjectUse } from "./context"

type Raw = Readonly<Record<string, unknown>>

export type Shaping = Readonly<{
  hides?: ReadonlyArray<string>
  flags?: Readonly<Record<string, Flag.Flag<unknown>>>
  build?: (raw: Raw) => Record<string, unknown>
  project?: (raw: Raw) => ProjectUse
  present?: (result: unknown) => unknown
}>

const sortFlag = Flag.String("sort").pipe(
  Flag.withDescription(
    `Sort by ${SortKey.literals.map((key) => `\`${key}\``).join(", ")}, with \`:asc\` or \`:desc\` after it (e.g. \`updated:desc\`); each key has a natural direction.`
  ),
  Flag.optional
)

export const parseSort = (value: string) => {
  const [key, dir, ...rest] = value.split(":")
  const keyParsed = SortKey.literals.find((literal) => literal === key)
  const dirParsed =
    dir === undefined ? undefined : SortDir.literals.find((d) => d === dir)
  return keyParsed === undefined ||
    rest.length > 0 ||
    (dir !== undefined && dirParsed === undefined)
    ? undefined
    : { key: keyParsed, dir: dirParsed ?? NATURAL_SORT_DIR[keyParsed] }
}

const kindFlag = Flag.Literals("kind", GroupKind.literals).pipe(
  Flag.withDescription("Group kinds to include. Repeat for several."),
  Flag.atLeast(0)
)

const activeFlag = Flag.Boolean("active").pipe(
  Flag.withDescription(
    "Sprints only: `--active` keeps sprints running now, `--no-active` planned or completed ones."
  ),
  Flag.optional
)

export const groupFilter = (
  kind: ReadonlyArray<string>,
  active: Option.Option<boolean>
) => {
  const filter: Record<string, unknown> = {}
  if (kind.length > 0) filter["kind"] = kind
  if (Option.isSome(active)) filter["active"] = active.value
  return Object.keys(filter).length === 0 ? {} : { filter }
}

const given = (raw: Raw, name: string) => {
  const value = raw[name]
  return Option.isOption(value) ? value : Option.fromNullishOr(value)
}

const docsSpaceFlag = Flag.Literals("space", [
  "all",
  ...DocSpaceKind.literals
]).pipe(
  Flag.withDescription(
    "Docs in your `personal` space, the org's `general` space, every `project`, or `all` of them. Defaults to your default project, or to `all` without one."
  ),
  Flag.optional
)

const docsFilter = {
  hides: ["space"],
  flags: { space: docsSpaceFlag },
  build: (raw) =>
    Option.match(
      Option.filter(given(raw, "space"), (space) => space !== "all"),
      { onNone: () => ({}), onSome: (space) => ({ space }) }
    ),
  project: (raw) => ({
    from: Option.isSome(given(raw, "space")) ? "flag" : "configured"
  })
} satisfies Shaping

const byDocId = {
  project: () => ({ from: "flag" }),
  present: presentDoc
} satisfies Shaping

export const shapings: Partial<Readonly<Record<ToolName, Shaping>>> = {
  list_tickets: {
    hides: ["sort"],
    flags: { sort: sortFlag },
    build: (raw) =>
      Option.match(given(raw, "sort"), {
        onNone: () => ({}),
        onSome: (value) => ({ sort: parseSort(String(value)) ?? value })
      })
  },
  list_groups: {
    hides: ["filter"],
    flags: { kind: kindFlag, active: activeFlag },
    build: (raw) => {
      const kind = raw["kind"]
      return groupFilter(
        Array.isArray(kind) ? kind.map(String) : [],
        Option.filter(given(raw, "active"), Predicate.isBoolean)
      )
    }
  },
  list_doc_spaces: { present: presentDocSpaces },
  list_docs: { ...docsFilter, present: presentDocTree },
  search_docs: { ...docsFilter, present: presentDocHits },
  get_doc: byDocId,
  update_doc: byDocId,
  move_doc: byDocId,
  create_doc: {
    project: (raw) =>
      Option.getOrElse(given(raw, "space"), () => "project") === "project"
        ? {
            from: "anywhere",
            otherwise:
              "\n\nFor a doc outside projects, pass --space personal or --space general."
          }
        : { from: "flag" },
    present: presentDoc
  }
}
