import {
  Doc,
  DocSpaceSummary,
  DocTextHit,
  DocTree,
  type DocSpaceRef
} from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const spaceText = (space: DocSpaceRef) =>
  space.kind === "project" ? `project/${space.projectSlug}` : space.kind

const withSpaceText = <
  T extends Readonly<{ id: string; title: string; space: DocSpaceRef }>
>({
  id,
  title,
  space,
  ...rest
}: T) => ({ id, title, space: spaceText(space), ...rest })

const presenter = <A, I>(
  schema: Schema.Codec<A, I>,
  present: (value: I) => Schema.Json
) => {
  const decode = Schema.decodeUnknownOption(Schema.toEncoded(schema))
  return (result: Schema.Json) =>
    Option.match(decode(result), { onNone: () => result, onSome: present })
}

export const presentDocSpaces = presenter(
  Schema.Array(DocSpaceSummary),
  (spaces) =>
    spaces.map(({ docCount, canWrite, ...space }) => ({
      space: spaceText(space),
      docCount,
      canWrite
    }))
)
export const presentDocTree = presenter(DocTree, ({ docs }) =>
  docs.map(withSpaceText)
)
export const presentDocHits = presenter(Schema.Array(DocTextHit), (hits) =>
  hits.map(withSpaceText)
)
export const presentDoc = presenter(Doc, withSpaceText)
