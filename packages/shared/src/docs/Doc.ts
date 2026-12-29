import * as Schema from "effect/Schema"

import { PrepareAttachmentInput } from "../attachments/Attachment"
import { Slug } from "../projects/Project"
import {
  TicketTextSearchQuery,
  TicketTextSnippet
} from "../tickets/TicketTextSearch"

const FORBIDDEN_CHARACTER = /[\\/:*?"<>|\p{Cc}]/u
const NAME_MAX_BYTES = 200
const SLUG_MAX_LENGTH = 60
const encoder = new TextEncoder()

export const isDocName = (name: string) =>
  name.length > 0 &&
  encoder.encode(name).length <= NAME_MAX_BYTES &&
  !name.startsWith(".") &&
  !name.startsWith(" ") &&
  !name.endsWith(" ") &&
  !name.endsWith(".") &&
  !FORBIDDEN_CHARACTER.test(name)

export const isDocPath = (path: string) =>
  path.length <= 512 && path.split("/").every(isDocName)

export const docSlug = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, "") || "untitled"

export const DocId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9]{8}$/u)),
  Schema.brand("DocId")
)
export type DocId = typeof DocId.Type

export const DocTitle = Schema.String.pipe(
  Schema.check(
    Schema.isTrimmed(),
    Schema.isMinLength(1),
    Schema.isMaxLength(200),
    Schema.isPattern(/^[^\p{Cc}]*$/u)
  )
).annotate({
  description: "The doc's title, as people see it. It names the doc's file."
})
export type DocTitle = typeof DocTitle.Type

const DOC_CONTENT_MAX_BYTES = 5 * 1024 * 1024

export const isDocContent = (content: string) =>
  encoder.encode(content).length <= DOC_CONTENT_MAX_BYTES

export const DocContent = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(isDocContent, { expected: "a doc of at most 5 MB" })
  )
)

export const DocSpaceKind = Schema.Literals(["personal", "general", "project"])
export type DocSpaceKind = typeof DocSpaceKind.Type

export const OrgDocSpaceKind = Schema.Literals(["personal", "general"])
export type OrgDocSpaceKind = typeof OrgDocSpaceKind.Type

export const DocSpaceRef = Schema.Union([
  Schema.Struct({ kind: OrgDocSpaceKind }),
  Schema.Struct({ kind: Schema.Literal("project"), projectSlug: Slug })
]).annotate({
  description:
    "Where a doc lives: someone's own `personal` docs, the organization's `general` docs, or a project's."
})
export type DocSpaceRef = typeof DocSpaceRef.Type

const CanWrite = Schema.Boolean.annotate({
  description: "Whether the caller may change the docs here."
})

const spaceSummaryFields = { docCount: Schema.Finite, canWrite: CanWrite }

export const DocSpaceSummary = Schema.Union([
  Schema.Struct({ kind: OrgDocSpaceKind, ...spaceSummaryFields }),
  Schema.Struct({
    kind: Schema.Literal("project"),
    projectSlug: Slug,
    ...spaceSummaryFields
  })
])
export type DocSpaceSummary = typeof DocSpaceSummary.Type

const ParentId = Schema.NullOr(DocId).annotate({
  description: "The doc this one sits under, or null for a top-level doc."
})

const UpdatedAt = Schema.NullOr(Schema.DateFromString).annotate({
  description:
    "When the doc's content last changed, or null when nobody recorded it."
})

export const DocSummary = Schema.Struct({
  id: DocId,
  parentId: ParentId,
  title: DocTitle,
  updatedAt: UpdatedAt,
  pinned: Schema.Boolean.annotate({
    description:
      "Whether the doc is pinned as a card on its space's docs page, for everyone."
  }),
  space: DocSpaceRef,
  canWrite: CanWrite
})
export type DocSummary = typeof DocSummary.Type

export const MAX_DOC_DEPTH = 3

export const DocTree = Schema.Struct({ docs: Schema.Array(DocSummary) })
export type DocTree = typeof DocTree.Type

export const Doc = Schema.Struct({
  ...DocSummary.fields,
  content: Schema.String,
  createdBy: Schema.NullOr(Schema.String).annotate({
    description:
      "The user id of whoever created the doc, or null when nobody recorded it."
  }),
  createdAt: Schema.NullOr(Schema.DateFromString).annotate({
    description: "When the doc was created, or null when nobody recorded it."
  }),
  updatedAt: UpdatedAt
})
export type Doc = typeof Doc.Type

export const CreateDocInput = Schema.Struct({
  id: Schema.optional(DocId).annotate({
    description:
      "The new doc's id, when the caller picks it. Omit it to get a fresh one."
  }),
  parentId: ParentId,
  title: DocTitle,
  content: DocContent
})
export type CreateDocInput = typeof CreateDocInput.Type

export const UpdateDocInput = Schema.Struct({ content: DocContent })
export type UpdateDocInput = typeof UpdateDocInput.Type

export const RenameDocInput = Schema.Struct({ title: DocTitle })
export type RenameDocInput = typeof RenameDocInput.Type

export const PinDocInput = Schema.Struct({ pinned: Schema.Boolean })
export type PinDocInput = typeof PinDocInput.Type

export const MoveDocInput = Schema.Struct({ parentId: ParentId })
export type MoveDocInput = typeof MoveDocInput.Type

const DocsFilter = {
  space: Schema.optional(DocSpaceKind),
  projectSlug: Schema.optional(Slug)
}

export const OrgDocsQuery = Schema.Struct(DocsFilter)
export type OrgDocsQuery = typeof OrgDocsQuery.Type

export const OrgDocsSearchQuery = Schema.Struct({
  ...TicketTextSearchQuery.fields,
  ...DocsFilter
})
export type OrgDocsSearchQuery = typeof OrgDocsSearchQuery.Type

export const CreateOrgDocInput = Schema.Union([
  Schema.Struct({ ...CreateDocInput.fields, space: OrgDocSpaceKind }),
  Schema.Struct({
    ...CreateDocInput.fields,
    space: Schema.Literal("project"),
    projectSlug: Slug
  })
])
export type CreateOrgDocInput = typeof CreateOrgDocInput.Type

export const MoveOrgDocInput = Schema.Union([
  Schema.Struct({
    ...MoveDocInput.fields,
    targetSpace: Schema.optionalKey(Schema.Never)
  }),
  Schema.Struct({ ...MoveDocInput.fields, targetSpace: OrgDocSpaceKind }),
  Schema.Struct({
    ...MoveDocInput.fields,
    targetSpace: Schema.Literal("project"),
    targetProjectSlug: Slug
  })
])
export type MoveOrgDocInput = typeof MoveOrgDocInput.Type

export const PrepareDocAttachmentInput = Schema.Struct({
  ...PrepareAttachmentInput.fields,
  space: OrgDocSpaceKind
})
export type PrepareDocAttachmentInput = typeof PrepareDocAttachmentInput.Type

export const DocTextHit = Schema.Struct({
  id: DocId,
  title: DocTitle,
  space: DocSpaceRef,
  match: Schema.Union([
    Schema.Struct({ where: Schema.Literal("title") }),
    Schema.Struct({
      where: Schema.Literal("content"),
      snippet: TicketTextSnippet
    })
  ])
})
export type DocTextHit = typeof DocTextHit.Type
