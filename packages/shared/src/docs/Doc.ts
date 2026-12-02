import * as Schema from "effect/Schema"

const FORBIDDEN_CHARACTER = /[\\/:*?"<>|\p{Cc}]/u

export const isDocName = (name: string) =>
  name.length > 0 &&
  name.length <= 120 &&
  !name.startsWith(".") &&
  !name.startsWith(" ") &&
  !name.endsWith(" ") &&
  !name.endsWith(".") &&
  !FORBIDDEN_CHARACTER.test(name)

export const isDocPath = (path: string) =>
  path.length <= 512 && path.split("/").every(isDocName)

export const docName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

export const parentFolder = (path: string) => {
  const slash = path.lastIndexOf("/")
  return slash === -1 ? null : path.slice(0, slash)
}

export const ancestorFolders = (path: string) =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, index, names) => names.slice(0, index + 1).join("/"))

export const DocId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9]{8}$/u)),
  Schema.brand("DocId")
)
export type DocId = typeof DocId.Type

export const DocPath = Schema.String.pipe(
  Schema.check(Schema.makeFilter(isDocPath)),
  Schema.brand("DocPath")
).annotate({
  description:
    "A doc or folder path inside the project's docs, folders separated by `/`, without the `.md` extension. Names can't start with a dot or a space, end with a dot or a space, or contain `\\ : * ? \" < > |`."
})
export type DocPath = typeof DocPath.Type

export const DocSummary = Schema.Struct({
  id: DocId,
  path: DocPath
})
export type DocSummary = typeof DocSummary.Type

export const DocTree = Schema.Struct({
  docs: Schema.Array(DocSummary),
  folders: Schema.Array(DocPath)
})
export type DocTree = typeof DocTree.Type

export const Doc = Schema.Struct({
  ...DocSummary.fields,
  content: Schema.String,
  revision: Schema.String.annotate({
    description:
      "The version of the doc that was read. Send it back with an update so a newer version is never overwritten."
  })
})
export type Doc = typeof Doc.Type

export const CreateDocInput = Schema.Struct({
  path: DocPath,
  content: Schema.String
})
export type CreateDocInput = typeof CreateDocInput.Type

export const UpdateDocInput = Schema.Struct({
  content: Schema.String,
  revision: Schema.String
})
export type UpdateDocInput = typeof UpdateDocInput.Type

export const MoveDocInput = Schema.Struct({ path: DocPath })
export type MoveDocInput = typeof MoveDocInput.Type

export const DocFolderInput = Schema.Struct({ path: DocPath })
export type DocFolderInput = typeof DocFolderInput.Type

export const MoveDocFolderInput = Schema.Struct({ from: DocPath, to: DocPath })
export type MoveDocFolderInput = typeof MoveDocFolderInput.Type
