import {
  assigneeOwner,
  DueChange,
  extractMentionLinks,
  TicketFlag
} from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { parseMarkdownFile } from "../markdown/fileContent"

const PeopleFrontmatter = Schema.Struct({
  createdBy: Schema.optional(Schema.NonEmptyString),
  updatedBy: Schema.optional(Schema.NonEmptyString),
  assignees: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  flag: Schema.optional(
    Schema.NullOr(Schema.Struct({ by: TicketFlag.fields.by }))
  ),
  dueHistory: Schema.optional(
    Schema.Array(Schema.Struct({ by: DueChange.fields.by }))
  )
})

const decodePeopleFrontmatter = Schema.decodeUnknownOption(PeopleFrontmatter)

const frontmatterUserIds = (content: string) =>
  Option.match(decodePeopleFrontmatter(parseMarkdownFile(content).data), {
    onNone: () => [],
    onSome: ({
      createdBy,
      updatedBy,
      assignees = [],
      flag,
      dueHistory = []
    }) => [
      ...(createdBy === undefined ? [] : [createdBy]),
      ...(updatedBy === undefined ? [] : [updatedBy]),
      ...assignees.map(assigneeOwner),
      ...(flag === undefined || flag === null ? [] : [flag.by]),
      ...dueHistory.map(({ by }) => by)
    ]
  })

export const markdownUserIds = (content: string) => [
  ...frontmatterUserIds(content),
  ...extractMentionLinks(content).flatMap((link) =>
    link.parsed?.type === "user" ? [link.parsed.id] : []
  )
]
