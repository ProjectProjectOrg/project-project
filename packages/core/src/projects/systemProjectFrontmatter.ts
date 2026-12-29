import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import type { Frontmatter } from "../markdown/fileContent"

export const SystemProjectRole = Schema.Literals(["feedback"])
export type SystemProjectRole = typeof SystemProjectRole.Type

const SYSTEM_KEY = "system"

const decodeSystemRole = Schema.decodeUnknownOption(SystemProjectRole)

export const systemRoleFrom = (data: Frontmatter) =>
  decodeSystemRole(data[SYSTEM_KEY])

export const withSystemRole = (
  frontmatter: Frontmatter,
  role: Option.Option<SystemProjectRole>
) => {
  const { [SYSTEM_KEY]: _previous, ...rest } = frontmatter
  return Option.match(role, {
    onNone: () => rest,
    onSome: (value) => ({ ...rest, [SYSTEM_KEY]: value })
  })
}
