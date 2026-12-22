import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  attachmentReference,
  docIndex,
  organization,
  projectIndex
} from "@pp/db/schema"
import { sha256Hex } from "@pp/db/sha256"
import {
  type CreateDocInput,
  type DocTextHit,
  type DocTree,
  type MoveDocInput,
  type PinDocInput,
  type RenameDocInput,
  type TicketTextSearchQuery,
  Doc,
  DocConflict,
  DocId,
  DocTitle,
  CurrentUser,
  NotFound,
  ProjectScope,
  MAX_DOC_DEPTH,
  docSlug,
  isDocPath
} from "@pp/shared"
import { and, eq, notInArray, or, sql } from "drizzle-orm"
import * as Arr from "effect/Array"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import { flow } from "effect/Function"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Random from "effect/Random"
import * as Schema from "effect/Schema"

import { reconcileMarkdown, setReferences } from "../attachments/references"
import * as KeyedLock from "../locks/KeyedLock"
import {
  descriptionContent,
  markdownFileContent,
  parseMarkdownFile
} from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import type { TicketProject } from "../tickets/ticketProject"
import {
  matchTicketText,
  rawTextFilter,
  searchWords
} from "../tickets/ticketTextSearch"
import { docTitleFromName, parentPath, renamedUnder } from "./docPaths"

export type DocProject = Pick<TicketProject, "orgSlug" | "slug" | "projectId">

export type DocBody = Readonly<{ content: string; fileHash: string }>

type IndexRow = typeof docIndex.$inferSelect

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
const INSERT_BATCH = 500
const MAX_PATH_LENGTH = 512
const SEARCH_DEFAULT_LIMIT = 20
const SEARCH_CONCURRENCY = 16

const failed = (message: string) => (cause: unknown) =>
  new Markdown.MarkdownError({ cause, message })

const fromScope = (scope: ProjectScope["Service"]) => ({
  orgSlug: scope.orgSlug,
  slug: scope.slug,
  projectId: scope.projectId
})

const parse = (file: string, raw: string) =>
  Effect.try({
    try: () => parseMarkdownFile(raw),
    catch: failed(`parse failed: ${file}`)
  })

const DocMeta = Schema.Struct({
  createdBy: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed(null))
  ),
  createdAt: Schema.NullOr(Schema.DateFromString).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed(null))
  ),
  updatedAt: Schema.NullOr(Schema.DateFromString).pipe(
    Schema.withDecodingDefaultTypeKey(Effect.succeed(null))
  )
})
const noMeta = { createdBy: null, createdAt: null, updatedAt: null }
const docMeta = flow(
  Schema.decodeUnknownOption(DocMeta),
  Option.getOrElse(() => noMeta)
)

const isDocId = Schema.is(DocId)
const isDocTitle = Schema.is(DocTitle)
const makeDocId = Schema.decodeUnknownSync(DocId)
const makeDocTitle = Schema.decodeUnknownSync(DocTitle)

const summary = (row: IndexRow) => ({
  id: makeDocId(row.docId),
  parentId: row.parentId === null ? null : makeDocId(row.parentId),
  title: makeDocTitle(row.title),
  updatedAt: row.updatedAt,
  pinned: row.pinned
})

const underPath = (projectId: string, docPath: string) =>
  and(
    eq(docIndex.projectId, projectId),
    or(
      eq(docIndex.path, docPath),
      sql`starts_with(${docIndex.path}, ${`${docPath}/`})`
    )
  )

const depthOf = (docPath: string) => docPath.split("/").length

// Whether a doc can live at `docPath` with `below` under it. The depth
// limit only refuses what would get deeper (`from`, where a moved doc sat
// before): a rename, or a move that keeps or lowers the depth, still works
// for a tree that was already deeper than the limit.
const fits = (
  docPath: string,
  below: ReadonlyArray<{ path: string }>,
  from: string | null = null
) => {
  const keepsDepth = from !== null && depthOf(docPath) <= depthOf(from)
  return [docPath, ...below.map((row) => row.path)].every(
    (each) =>
      each.length <= MAX_PATH_LENGTH &&
      (keepsDepth || depthOf(each) <= MAX_DOC_DEPTH) &&
      isDocPath(each)
  )
}

export class Docs extends Context.Service<
  Docs,
  Readonly<{
    list: () => Effect.Effect<DocTree, never, ProjectScope>
    search: (
      query: TicketTextSearchQuery
    ) => Effect.Effect<ReadonlyArray<DocTextHit>, never, ProjectScope>
    get: (
      id: DocId
    ) => Effect.Effect<Doc, NotFound | Markdown.MarkdownError, ProjectScope>
    create: (
      input: CreateDocInput
    ) => Effect.Effect<
      Doc,
      NotFound | DocConflict | Markdown.MarkdownError,
      ProjectScope | CurrentUser
    >
    readBody: (
      project: DocProject,
      id: DocId
    ) => Effect.Effect<DocBody, NotFound | Markdown.MarkdownError>
    writeBody: (
      project: DocProject,
      id: DocId,
      content: string
    ) => Effect.Effect<DocBody, NotFound | Markdown.MarkdownError>
    rename: (
      id: DocId,
      input: RenameDocInput
    ) => Effect.Effect<
      Doc,
      NotFound | DocConflict | Markdown.MarkdownError,
      ProjectScope
    >
    move: (
      id: DocId,
      input: MoveDocInput
    ) => Effect.Effect<
      Doc,
      NotFound | DocConflict | Markdown.MarkdownError,
      ProjectScope
    >
    pin: (
      id: DocId,
      input: PinDocInput
    ) => Effect.Effect<Doc, NotFound | Markdown.MarkdownError, ProjectScope>
    remove: (
      id: DocId
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError, ProjectScope>
    rebuildIndex: (
      project: DocProject
    ) => Effect.Effect<Readonly<{ docs: number }>, Markdown.MarkdownError>
  }>
>()("@pp/server-core/docs/Docs") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const markdown = yield* Markdown.Markdown
  const locks = yield* KeyedLock.KeyedLock

  const docsDir = (project: DocProject) =>
    path.join(markdown.projectDir(project.orgSlug, project.slug), "docs")
  const childrenDir = (project: DocProject, docPath: string | null) =>
    docPath === null
      ? docsDir(project)
      : path.join(docsDir(project), ...docPath.split("/"))
  const docFile = (project: DocProject, docPath: string) =>
    `${childrenDir(project, docPath)}.md`

  const locked = <A, E, R>(
    effect: (project: DocProject) => Effect.Effect<A, E, R>
  ) =>
    Effect.flatMap(ProjectScope, (scope) =>
      locks.withLock(
        KeyedLock.LockKey.docFiles(scope.orgSlug, scope.slug),
        effect(fromScope(scope))
      )
    )

  const readFile = (file: string) =>
    fs.readFileString(file, "utf8").pipe(
      Effect.mapError((cause) =>
        Match.value(cause.reason).pipe(
          Match.tag("NotFound", () => new NotFound()),
          Match.orElse(failed(`read failed: ${file}`))
        )
      )
    )

  const exists = (file: string) => fs.exists(file).pipe(Effect.orDie)

  const listDir = (dir: string) =>
    fs.readDirectory(dir).pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed<ReadonlyArray<string>>([])
      ),
      Effect.orDie
    )

  const newId = Effect.gen(function* () {
    let id = ""
    for (let i = 0; i < 8; i++)
      id +=
        ID_ALPHABET[
          yield* Random.nextIntBetween(0, ID_ALPHABET.length, {
            halfOpen: true
          })
        ]
    return makeDocId(id)
  })

  const writeFile = Effect.fn("Docs.writeFile")(function* (
    file: string,
    content: string
  ) {
    const temporary = path.join(
      path.dirname(file),
      `.${path.basename(file)}.${yield* newId}.tmp`
    )
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs.writeFileString(temporary, content, { flag: "wx" })
      yield* fs.rename(temporary, file)
    }).pipe(
      Effect.mapError(failed(`write failed: ${file}`)),
      Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore))
    )
  })

  const idTaken = (projectId: string, id: DocId) =>
    db
      .select({ docId: docIndex.docId })
      .from(docIndex)
      .where(and(eq(docIndex.projectId, projectId), eq(docIndex.docId, id)))
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows.length > 0)
      )

  const unusedId = (projectId: string) =>
    Effect.gen(function* () {
      while (true) {
        const id = yield* newId
        if (!(yield* idTaken(projectId, id))) return id
      }
    })

  const claimId = (projectId: string, id: DocId) =>
    Effect.flatMap(idTaken(projectId, id), (taken) =>
      taken
        ? Effect.fail(new DocConflict({ kind: "id_taken" }))
        : Effect.succeed(id)
    )

  const indexed = (projectId: string, id: DocId) =>
    db
      .select()
      .from(docIndex)
      .where(and(eq(docIndex.projectId, projectId), eq(docIndex.docId, id)))
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined ? Effect.fail(new NotFound()) : Effect.succeed(row)
        )
      )

  const descendants = (projectId: string, docPath: string) =>
    db
      .select({ docId: docIndex.docId, path: docIndex.path })
      .from(docIndex)
      .where(
        and(
          eq(docIndex.projectId, projectId),
          sql`starts_with(${docIndex.path}, ${`${docPath}/`})`
        )
      )
      .pipe(Effect.orDie)

  const isTaken = Effect.fn("Docs.isTaken")(function* (
    project: DocProject,
    candidate: string
  ) {
    const [row] = yield* db
      .select({ docId: docIndex.docId })
      .from(docIndex)
      .where(
        and(
          eq(docIndex.projectId, project.projectId),
          sql`lower(${docIndex.path}) = ${candidate.toLowerCase()}`
        )
      )
      .pipe(Effect.orDie)
    if (row !== undefined) return true
    const name = candidate.slice(candidate.lastIndexOf("/") + 1).toLowerCase()
    const siblings = yield* listDir(path.dirname(docFile(project, candidate)))
    return siblings.some((each) =>
      [name, `${name}.md`].includes(each.toLowerCase())
    )
  })

  const freePath = Effect.fn("Docs.freePath")(function* (
    project: DocProject,
    parent: string | null,
    base: string
  ) {
    const at = (n: number) => {
      const name = n === 1 ? base : `${base}-${n}`
      return parent === null ? name : `${parent}/${name}`
    }
    let n = 1
    while (yield* isTaken(project, at(n))) n++
    return at(n)
  })

  const relocate = Effect.fn("Docs.relocate")(function* (
    project: DocProject,
    row: IndexRow,
    to: string,
    changes: Partial<Pick<IndexRow, "parentId">>
  ) {
    const below = yield* descendants(project.projectId, row.path)
    const moved = below.map((each) => ({
      docId: each.docId,
      path: renamedUnder(each.path, row.path, to)
    }))
    if (!fits(to, moved, row.path))
      return yield* new DocConflict({ kind: "too_deep" })
    const hasChildren = yield* exists(childrenDir(project, row.path))
    const rename = (from: string, target: string) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.dirname(docFile(project, target)), {
          recursive: true
        })
        yield* fs.rename(docFile(project, from), docFile(project, target))
        if (hasChildren)
          yield* fs
            .rename(childrenDir(project, from), childrenDir(project, target))
            .pipe(
              Effect.onError(() =>
                fs
                  .rename(docFile(project, target), docFile(project, from))
                  .pipe(Effect.ignore)
              )
            )
      }).pipe(Effect.mapError(failed(`move failed: ${from}`)))
    yield* rename(row.path, to)
    yield* db
      .transaction((tx) =>
        Effect.gen(function* () {
          yield* tx
            .update(docIndex)
            .set({ path: to, ...changes })
            .where(
              and(
                eq(docIndex.projectId, project.projectId),
                eq(docIndex.docId, row.docId)
              )
            )
          for (const each of moved)
            yield* tx
              .update(docIndex)
              .set({ path: each.path })
              .where(
                and(
                  eq(docIndex.projectId, project.projectId),
                  eq(docIndex.docId, each.docId)
                )
              )
        })
      )
      .pipe(
        Effect.orDie,
        Effect.onError(() => rename(to, row.path).pipe(Effect.ignore))
      )
    return to
  })

  const readDoc = Effect.fn("Docs.readDoc")(function* (
    project: DocProject,
    row: IndexRow
  ) {
    const file = docFile(project, row.path)
    const parsed = yield* parse(file, yield* readFile(file))
    return {
      ...summary(row),
      content: descriptionContent(parsed.content),
      ...docMeta(parsed.data)
    } satisfies Doc
  })

  const list = Effect.fn("Docs.list")(function* () {
    const scope = yield* ProjectScope
    const rows = yield* db
      .select()
      .from(docIndex)
      .where(eq(docIndex.projectId, scope.projectId))
      .orderBy(docIndex.title)
      .pipe(Effect.orDie)
    return { docs: rows.map(summary) } satisfies DocTree
  })

  const search = Effect.fn("Docs.search")(function* (
    query: TicketTextSearchQuery
  ) {
    const scope = yield* ProjectScope
    const project = fromScope(scope)
    const words = searchWords(query.q)
    const mayMatch = rawTextFilter(words)
    const rows = yield* db
      .select()
      .from(docIndex)
      .where(eq(docIndex.projectId, scope.projectId))
      .pipe(Effect.orDie)
    const hits = yield* Effect.forEach(
      rows,
      (row) =>
        Effect.gen(function* () {
          const file = docFile(project, row.path)
          const raw = yield* readFile(file)
          if (!mayMatch(raw)) return []
          const { data, content } = yield* parse(file, raw)
          if (data.id !== row.docId) return []
          const match = matchTicketText(
            { title: row.title, body: content },
            words
          )
          return match === null ? [] : [{ row, match }]
        }).pipe(Effect.orElseSucceed(() => [])),
      { concurrency: SEARCH_CONCURRENCY }
    )
    return hits
      .flat()
      .toSorted(
        (a, b) =>
          b.match.score - a.match.score ||
          a.row.title.localeCompare(b.row.title)
      )
      .slice(0, query.limit ?? SEARCH_DEFAULT_LIMIT)
      .map(({ row, match }) => {
        const { id, title } = summary(row)
        return match.where === "title"
          ? ({ id, title, match: { where: "title" } } satisfies DocTextHit)
          : ({
              id,
              title,
              match: { where: "content", snippet: match.snippet }
            } satisfies DocTextHit)
      })
  })

  const get = Effect.fn("Docs.get")(function* (id: DocId) {
    return yield* locked((project) =>
      Effect.flatMap(indexed(project.projectId, id), (row) =>
        readDoc(project, row)
      )
    )
  })

  const create = Effect.fn("Docs.create")(function* (input: CreateDocInput) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const id =
          input.id === undefined
            ? yield* unusedId(project.projectId)
            : yield* claimId(project.projectId, input.id)
        const parent =
          input.parentId === null
            ? null
            : (yield* indexed(project.projectId, input.parentId)).path
        const docPath = yield* freePath(project, parent, docSlug(input.title))
        if (!fits(docPath, []))
          return yield* new DocConflict({ kind: "too_deep" })
        const file = docFile(project, docPath)
        const createdBy = (yield* CurrentUser).id
        const now = DateTime.toDateUtc(yield* DateTime.now)
        yield* writeFile(
          file,
          markdownFileContent(
            {
              id,
              title: input.title,
              createdBy,
              createdAt: now.toISOString(),
              updatedAt: now.toISOString()
            },
            input.content
          )
        )
        yield* db
          .insert(docIndex)
          .values({
            projectId: project.projectId,
            docId: id,
            parentId: input.parentId,
            title: input.title,
            path: docPath,
            updatedAt: now
          })
          .pipe(
            Effect.orDie,
            Effect.onError(() =>
              fs.remove(file, { force: true }).pipe(Effect.ignore)
            )
          )
        yield* reconcileMarkdown(
          db,
          project,
          { kind: "doc", id },
          input.content
        )
        return {
          id,
          parentId: input.parentId,
          title: input.title,
          content: descriptionContent(input.content),
          pinned: false,
          createdBy,
          createdAt: now,
          updatedAt: now
        } satisfies Doc
      })
    )
  })

  const lockedFor = <A, E, R>(
    project: DocProject,
    effect: Effect.Effect<A, E, R>
  ) =>
    locks.withLock(
      KeyedLock.LockKey.docFiles(project.orgSlug, project.slug),
      effect
    )

  const readBody = Effect.fn("Docs.readBody")(function* (
    project: DocProject,
    id: DocId
  ) {
    return yield* lockedFor(
      project,
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        const file = docFile(project, row.path)
        const raw = yield* readFile(file)
        const parsed = yield* parse(file, raw)
        const content = descriptionContent(parsed.content)
        // The body's hash, not the file's: a pin or a rename rewrites the
        // frontmatter, and that mustn't make the doc's room look stale.
        return { content, fileHash: sha256Hex(content) } satisfies DocBody
      })
    )
  })

  const writeBody = Effect.fn("Docs.writeBody")(function* (
    project: DocProject,
    id: DocId,
    content: string
  ) {
    return yield* lockedFor(
      project,
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        const file = docFile(project, row.path)
        const parsed = yield* parse(file, yield* readFile(file))
        const now = DateTime.toDateUtc(yield* DateTime.now)
        const raw = markdownFileContent(
          {
            ...parsed.data,
            id,
            title: row.title,
            updatedAt: now.toISOString()
          },
          content
        )
        yield* db
          .update(docIndex)
          .set({ updatedAt: now })
          .where(
            and(
              eq(docIndex.projectId, project.projectId),
              eq(docIndex.docId, id)
            )
          )
          .pipe(Effect.orDie)
        yield* writeFile(file, raw)
        yield* reconcileMarkdown(db, project, { kind: "doc", id }, content)
        const body = descriptionContent(content)
        return { content: body, fileHash: sha256Hex(body) } satisfies DocBody
      })
    )
  })

  const rename = Effect.fn("Docs.rename")(function* (
    id: DocId,
    input: RenameDocInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        if (row.title === input.title) return yield* readDoc(project, row)
        const slug = docSlug(input.title)
        const name = row.path.slice(row.path.lastIndexOf("/") + 1)
        const keepsName = new RegExp(`^${slug}(-\\d+)?$`).test(name)
        const to = keepsName
          ? row.path
          : yield* freePath(project, parentPath(row.path), slug)
        const file = docFile(project, to)
        if (to !== row.path) yield* relocate(project, row, to, {})
        const parsed = yield* parse(file, yield* readFile(file))
        yield* writeFile(
          file,
          markdownFileContent(
            { ...parsed.data, id, title: input.title },
            parsed.content
          )
        )
        yield* db
          .update(docIndex)
          .set({ title: input.title })
          .where(
            and(
              eq(docIndex.projectId, project.projectId),
              eq(docIndex.docId, id)
            )
          )
          .pipe(Effect.orDie)
        return {
          ...summary(row),
          title: input.title,
          content: descriptionContent(parsed.content),
          ...docMeta(parsed.data)
        } satisfies Doc
      })
    )
  })

  const move = Effect.fn("Docs.move")(function* (
    id: DocId,
    input: MoveDocInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        if (input.parentId === row.parentId) return yield* readDoc(project, row)
        const parent =
          input.parentId === null
            ? null
            : (yield* indexed(project.projectId, input.parentId)).path
        if (
          parent !== null &&
          (parent === row.path || parent.startsWith(`${row.path}/`))
        )
          return yield* new DocConflict({ kind: "into_itself" })
        const name = row.path.slice(row.path.lastIndexOf("/") + 1)
        const to = yield* freePath(project, parent, name)
        yield* relocate(project, row, to, { parentId: input.parentId })
        return yield* readDoc(project, {
          ...row,
          path: to,
          parentId: input.parentId
        })
      })
    )
  })

  const pin = Effect.fn("Docs.pin")(function* (id: DocId, input: PinDocInput) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        const file = docFile(project, row.path)
        const parsed = yield* parse(file, yield* readFile(file))
        const { pinned: _pinned, ...data } = parsed.data
        yield* writeFile(
          file,
          markdownFileContent(
            input.pinned ? { ...data, pinned: true } : data,
            parsed.content
          )
        )
        yield* db
          .update(docIndex)
          .set({ pinned: input.pinned })
          .where(
            and(
              eq(docIndex.projectId, project.projectId),
              eq(docIndex.docId, id)
            )
          )
          .pipe(Effect.orDie)
        return yield* readDoc(project, { ...row, pinned: input.pinned })
      })
    )
  })

  const remove = Effect.fn("Docs.remove")(function* (id: DocId) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const row = yield* indexed(project.projectId, id)
        const below = yield* descendants(project.projectId, row.path)
        const paths = [row.path, ...below.map((each) => each.path)].toSorted(
          (a, b) => b.split("/").length - a.split("/").length
        )
        yield* Effect.gen(function* () {
          for (const docPath of paths) {
            yield* fs.remove(docFile(project, docPath), { force: true })
            const dir = childrenDir(project, docPath)
            if ((yield* exists(dir)) && (yield* listDir(dir)).length === 0)
              yield* fs.remove(dir, { recursive: true })
          }
        }).pipe(Effect.mapError(failed(`remove failed: ${row.path}`)))
        yield* db
          .delete(docIndex)
          .where(underPath(project.projectId, row.path))
          .pipe(Effect.orDie)
        yield* Effect.forEach(
          [id, ...below.map((each) => each.docId)],
          (docId) =>
            setReferences(
              db,
              project.projectId,
              { kind: "doc", id: docId },
              []
            ),
          { discard: true }
        )
      })
    )
  })

  const scan = Effect.fn("Docs.scan")(function* (project: DocProject) {
    const dir = docsDir(project)
    const names = yield* fs.readDirectory(dir, { recursive: true }).pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed<ReadonlyArray<string>>([])
      ),
      Effect.mapError(failed(`read failed: ${dir}`))
    )
    const files = new Set<string>()
    const folders: Array<string> = []
    for (const name of names) {
      const relative = name.split(path.sep).join("/")
      const info = yield* fs
        .stat(path.join(dir, name))
        .pipe(Effect.mapError(failed(`read failed: ${name}`)))
      if (info.type === "Directory" && isDocPath(relative))
        folders.push(relative)
      else if (
        info.type === "File" &&
        relative.endsWith(".md") &&
        isDocPath(relative.slice(0, -".md".length))
      )
        files.add(relative.slice(0, -".md".length))
    }
    for (const folder of folders)
      if (!files.has(folder)) {
        const name = folder.slice(folder.lastIndexOf("/") + 1)
        yield* writeFile(
          docFile(project, folder),
          markdownFileContent(
            { id: yield* newId, title: docTitleFromName(name) },
            ""
          )
        )
        files.add(folder)
      }

    const previous = new Map(
      (yield* db
        .select({ docId: docIndex.docId, path: docIndex.path })
        .from(docIndex)
        .where(eq(docIndex.projectId, project.projectId))
        .pipe(Effect.orDie)).map((row) => [row.docId, row.path])
    )
    const entries: Array<
      { path: string } & ReturnType<typeof parseMarkdownFile>
    > = []
    const included = new Set<string>()
    const lowerPaths = new Set<string>()
    for (const docPath of [...files].toSorted()) {
      const parent = parentPath(docPath)
      if (parent !== null && !included.has(parent)) continue
      if (lowerPaths.has(docPath.toLowerCase())) {
        yield* Effect.logWarning(
          "skipped doc whose name differs only by case",
          {
            path: docPath
          }
        )
        continue
      }
      const file = docFile(project, docPath)
      const raw = yield* readFile(file).pipe(
        Effect.catchTag("NotFound", () => Effect.succeed(null))
      )
      if (raw === null) continue
      const parsed = yield* parse(file, raw).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("skipped unreadable doc", { file, error })
        ),
        Effect.option
      )
      if (Option.isNone(parsed)) continue
      included.add(docPath)
      lowerPaths.add(docPath.toLowerCase())
      entries.push({ path: docPath, ...parsed.value })
    }

    const owners = new Map<string, string>()
    for (const entry of entries)
      if (isDocId(entry.data.id) && previous.get(entry.data.id) === entry.path)
        owners.set(entry.data.id, entry.path)
    for (const entry of entries)
      if (isDocId(entry.data.id) && !owners.has(entry.data.id))
        owners.set(entry.data.id, entry.path)

    const ids = new Map<string, DocId>()
    const rows: Array<typeof docIndex.$inferInsert> = []
    const bodies: Array<Readonly<{ id: DocId; content: string }>> = []
    for (const entry of entries) {
      const owned =
        isDocId(entry.data.id) && owners.get(entry.data.id) === entry.path
      let id = owned ? makeDocId(entry.data.id) : yield* newId
      if (!owned) while (owners.has(id) || ids.has(id)) id = yield* newId
      const name = entry.path.slice(entry.path.lastIndexOf("/") + 1)
      const title = isDocTitle(entry.data.title)
        ? entry.data.title
        : docTitleFromName(name)
      if (!owned || title !== entry.data.title)
        yield* writeFile(
          docFile(project, entry.path),
          markdownFileContent({ ...entry.data, id, title }, entry.content)
        )
      ids.set(entry.path, id)
      owners.set(id, entry.path)
      const parent = parentPath(entry.path)
      rows.push({
        projectId: project.projectId,
        docId: id,
        parentId: parent === null ? null : (ids.get(parent) ?? null),
        title,
        path: entry.path,
        updatedAt: docMeta(entry.data).updatedAt,
        pinned: entry.data.pinned === true
      })
      bodies.push({ id, content: entry.content })
    }
    return { rows, bodies }
  })

  const rebuildIndex = Effect.fn("Docs.rebuildIndex")(function* (
    project: DocProject
  ) {
    return yield* locks.withLock(
      KeyedLock.LockKey.docFiles(project.orgSlug, project.slug),
      Effect.gen(function* () {
        const { rows, bodies } = yield* scan(project)
        yield* db
          .transaction((tx) =>
            Effect.gen(function* () {
              const ids = rows.map((row) => row.docId)
              yield* tx
                .delete(docIndex)
                .where(
                  and(
                    eq(docIndex.projectId, project.projectId),
                    ids.length === 0
                      ? undefined
                      : notInArray(docIndex.docId, ids)
                  )
                )
              // Parked first, so docs that swap paths don't trip the unique path index.
              yield* tx
                .update(docIndex)
                .set({ path: sql`'#rebuild/' || ${docIndex.docId}` })
                .where(eq(docIndex.projectId, project.projectId))
              for (const batch of Arr.chunksOf(rows, INSERT_BATCH))
                yield* tx
                  .insert(docIndex)
                  .values(batch)
                  .onConflictDoUpdate({
                    target: [docIndex.projectId, docIndex.docId],
                    set: {
                      parentId: sql`excluded.parent_id`,
                      title: sql`excluded.title`,
                      path: sql`excluded.path`,
                      updatedAt: sql`excluded.updated_at`,
                      pinned: sql`excluded.pinned`
                    }
                  })
            })
          )
          .pipe(Effect.orDie)
        const kept = new Set<string>(bodies.map((body) => body.id))
        const gone = (yield* db
          .selectDistinct({ id: attachmentReference.holderId })
          .from(attachmentReference)
          .where(
            and(
              eq(attachmentReference.projectId, project.projectId),
              eq(attachmentReference.holderKind, "doc")
            )
          )
          .pipe(Effect.orDie)).filter((row) => !kept.has(row.id))
        yield* Effect.forEach(
          gone,
          (row) =>
            setReferences(
              db,
              project.projectId,
              { kind: "doc", id: row.id },
              []
            ),
          { discard: true }
        )
        yield* Effect.forEach(
          bodies,
          (body) =>
            reconcileMarkdown(
              db,
              project,
              { kind: "doc", id: body.id },
              body.content
            ),
          { discard: true }
        )
        return { docs: rows.length }
      })
    )
  })

  return Docs.of({
    list,
    search,
    get,
    create,
    readBody,
    writeBody,
    pin,
    rename,
    move,
    remove,
    rebuildIndex
  })
})

export const layer = Layer.effect(Docs, make)

export const rebuildAllDocIndexes = Effect.gen(function* () {
  const db = yield* Db
  const docs = yield* Docs
  const projects = yield* db
    .select({
      orgSlug: organization.slug,
      projectId: projectIndex.id,
      slug: projectIndex.slug
    })
    .from(projectIndex)
    .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
    .where(publishedProject())
    .pipe(Effect.orDie)
  const counts = yield* Effect.forEach(
    projects,
    (project) =>
      docs.rebuildIndex(project).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("doc index rebuild failed", cause).pipe(
            Effect.annotateLogs({
              orgSlug: project.orgSlug,
              slug: project.slug
            }),
            Effect.as({ docs: 0 })
          )
        )
      ),
    { concurrency: 1 }
  )
  yield* Effect.logInfo("doc index rebuild complete", {
    projects: projects.length,
    docs: counts.reduce((total, count) => total + count.docs, 0)
  })
})

export const DocIndexRebuildLive = Layer.effectDiscard(
  Effect.forkScoped(rebuildAllDocIndexes)
)
