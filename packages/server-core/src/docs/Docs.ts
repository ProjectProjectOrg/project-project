import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import { docIndex, organization, projectIndex } from "@pp/db/schema"
import {
  ancestorFolders,
  parentFolder,
  type CreateDocInput,
  type DocFolderInput,
  type DocTree,
  type MoveDocFolderInput,
  type MoveDocInput,
  type UpdateDocInput,
  Doc,
  DocConflict,
  DocId,
  DocPath,
  NotFound,
  ProjectScope
} from "@pp/shared"
import { and, eq, or, sql } from "drizzle-orm"
import * as Arr from "effect/Array"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Random from "effect/Random"
import * as Schema from "effect/Schema"

import * as KeyedLock from "../locks/KeyedLock"
import {
  contentHash,
  markdownFileContent,
  parseMarkdownFile
} from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import type { TicketProject } from "../tickets/ticketProject"

type DocProject = Pick<TicketProject, "orgSlug" | "slug" | "projectId">

type IndexRow = typeof docIndex.$inferInsert

const KEEP_FILE = ".keep"
const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
const INSERT_BATCH = 500

const isWithin = (path: string, folder: string) =>
  path.toLowerCase().startsWith(`${folder.toLowerCase()}/`)

const failed = (message: string) => (cause: unknown) =>
  new Markdown.MarkdownError({ cause, message })

const fromScope = (scope: ProjectScope["Service"]) => ({
  orgSlug: scope.orgSlug,
  slug: scope.slug,
  projectId: scope.projectId
})

const inFolder = (projectId: string, folder: string) =>
  and(
    eq(docIndex.projectId, projectId),
    or(
      and(eq(docIndex.kind, "folder"), eq(docIndex.path, folder)),
      sql`starts_with(${docIndex.path}, ${`${folder}/`})`
    )
  )

const parse = (file: string, raw: string) =>
  Effect.try({
    try: () => parseMarkdownFile(raw),
    catch: failed(`parse failed: ${file}`)
  })

const isDocId = Schema.is(DocId)
const isDocPath = Schema.is(DocPath)
const makeDocId = Schema.decodeUnknownSync(DocId)
const makeDocPath = Schema.decodeUnknownSync(DocPath)

export class Docs extends Context.Service<
  Docs,
  Readonly<{
    list: () => Effect.Effect<DocTree, never, ProjectScope>
    get: (
      id: DocId
    ) => Effect.Effect<Doc, NotFound | Markdown.MarkdownError, ProjectScope>
    create: (
      input: CreateDocInput
    ) => Effect.Effect<Doc, DocConflict | Markdown.MarkdownError, ProjectScope>
    update: (
      id: DocId,
      input: UpdateDocInput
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
    remove: (
      id: DocId
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError, ProjectScope>
    createFolder: (
      input: DocFolderInput
    ) => Effect.Effect<void, DocConflict | Markdown.MarkdownError, ProjectScope>
    moveFolder: (
      input: MoveDocFolderInput
    ) => Effect.Effect<
      void,
      NotFound | DocConflict | Markdown.MarkdownError,
      ProjectScope
    >
    deleteFolder: (
      input: DocFolderInput
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError, ProjectScope>
    rebuildIndex: (
      project: DocProject
    ) => Effect.Effect<
      Readonly<{ docs: number; folders: number }>,
      Markdown.MarkdownError
    >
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
  const folderDir = (project: DocProject, folder: string) =>
    path.join(docsDir(project), ...folder.split("/"))
  const docFile = (project: DocProject, docPath: string) =>
    `${folderDir(project, docPath)}.md`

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

  const writeFile = Effect.fn("Docs.writeFile")(function* (
    file: string,
    content: string
  ) {
    const temporary = path.join(
      path.dirname(file),
      `.${path.basename(file)}.${yield* newId}.tmp`
    )
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(temporary, content, { flag: "wx" })
      yield* fs.rename(temporary, file)
    }).pipe(
      Effect.mapError(failed(`write failed: ${file}`)),
      Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore))
    )
  })

  const toDoc = Effect.fn("Docs.toDoc")(function* (
    id: DocId,
    docPath: DocPath,
    file: string,
    raw: string
  ) {
    const parsed = yield* parse(file, raw)
    return {
      id,
      path: docPath,
      content: parsed.content,
      revision: contentHash(raw)
    } satisfies Doc
  })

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

  const unusedId = (projectId: string) =>
    Effect.gen(function* () {
      while (true) {
        const id = yield* newId
        const [taken] = yield* db
          .select({ docId: docIndex.docId })
          .from(docIndex)
          .where(and(eq(docIndex.projectId, projectId), eq(docIndex.docId, id)))
          .pipe(Effect.orDie)
        if (taken === undefined) return id
      }
    })

  const indexedDoc = (projectId: string, id: DocId) =>
    db
      .select({ path: docIndex.path })
      .from(docIndex)
      .where(and(eq(docIndex.projectId, projectId), eq(docIndex.docId, id)))
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined
            ? Effect.fail(new NotFound())
            : Effect.succeed(makeDocPath(row.path))
        )
      )

  const indexedFolder = (projectId: string, folder: string) =>
    db
      .select({ path: docIndex.path })
      .from(docIndex)
      .where(
        and(
          eq(docIndex.projectId, projectId),
          eq(docIndex.kind, "folder"),
          eq(docIndex.path, folder)
        )
      )
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined ? Effect.fail(new NotFound()) : Effect.void
        )
      )

  const ensureFree = Effect.fn("Docs.ensureFree")(function* (
    projectId: string,
    target: string,
    current: string | null
  ) {
    const ancestors = ancestorFolders(target)
    const rows = yield* db
      .select({ kind: docIndex.kind, path: docIndex.path })
      .from(docIndex)
      .where(
        and(
          eq(docIndex.projectId, projectId),
          sql`lower(${docIndex.path}) in (${sql.join(
            [target, ...ancestors].map((p) => sql`${p.toLowerCase()}`),
            sql`, `
          )})`
        )
      )
      .pipe(Effect.orDie)
    const clash = rows.some((row) =>
      row.path.toLowerCase() === target.toLowerCase()
        ? row.path !== current
        : row.kind === "doc" || !ancestors.includes(row.path)
    )
    if (clash) return yield* new DocConflict({ kind: "path_taken" })
  })

  const ensureFolders = Effect.fn("Docs.ensureFolders")(function* (
    project: DocProject,
    folder: string | null
  ) {
    if (folder === null) return
    const folders = [...ancestorFolders(folder), folder]
    yield* fs
      .makeDirectory(folderDir(project, folder), { recursive: true })
      .pipe(Effect.mapError(failed(`write failed: ${folder}`)))
    yield* Effect.forEach(
      folders,
      (each) =>
        fs
          .writeFileString(path.join(folderDir(project, each), KEEP_FILE), "", {
            flag: "a"
          })
          .pipe(Effect.mapError(failed(`write failed: ${each}`))),
      { discard: true }
    )
    yield* db
      .insert(docIndex)
      .values(
        folders.map((each) => ({
          projectId: project.projectId,
          kind: "folder" as const,
          path: each,
          docId: null
        }))
      )
      .onConflictDoNothing()
      .pipe(Effect.orDie)
  })

  const list = Effect.fn("Docs.list")(function* () {
    const scope = yield* ProjectScope
    const rows = yield* db
      .select()
      .from(docIndex)
      .where(eq(docIndex.projectId, scope.projectId))
      .orderBy(docIndex.path)
      .pipe(Effect.orDie)
    return {
      docs: rows.flatMap((row) =>
        row.kind === "doc" && row.docId !== null
          ? [
              {
                id: makeDocId(row.docId),
                path: makeDocPath(row.path)
              }
            ]
          : []
      ),
      folders: rows.flatMap((row) =>
        row.kind === "folder" ? [makeDocPath(row.path)] : []
      )
    } satisfies DocTree
  })

  const get = Effect.fn("Docs.get")(function* (id: DocId) {
    const scope = yield* ProjectScope
    const project = fromScope(scope)
    const docPath = yield* indexedDoc(project.projectId, id)
    const file = docFile(project, docPath)
    return yield* toDoc(id, docPath, file, yield* readFile(file))
  })

  const create = Effect.fn("Docs.create")(function* (input: CreateDocInput) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        yield* ensureFree(project.projectId, input.path, null)
        const file = docFile(project, input.path)
        if (yield* fs.exists(file).pipe(Effect.orDie))
          return yield* new DocConflict({ kind: "path_taken" })
        const id = yield* unusedId(project.projectId)
        yield* ensureFolders(project, parentFolder(input.path))
        const raw = markdownFileContent({ id }, input.content)
        yield* writeFile(file, raw)
        yield* db
          .insert(docIndex)
          .values({
            projectId: project.projectId,
            kind: "doc",
            path: input.path,
            docId: id
          })
          .pipe(Effect.orDie)
        return yield* toDoc(id, input.path, file, raw)
      })
    )
  })

  const update = Effect.fn("Docs.update")(function* (
    id: DocId,
    input: UpdateDocInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const docPath = yield* indexedDoc(project.projectId, id)
        const file = docFile(project, docPath)
        const current = yield* readFile(file)
        if (contentHash(current) !== input.revision)
          return yield* new DocConflict({ kind: "stale" })
        const parsed = yield* parse(file, current)
        const raw = markdownFileContent({ ...parsed.data, id }, input.content)
        yield* writeFile(file, raw)
        return yield* toDoc(id, docPath, file, raw)
      })
    )
  })

  const move = Effect.fn("Docs.move")(function* (
    id: DocId,
    input: MoveDocInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const from = yield* indexedDoc(project.projectId, id)
        if (from !== input.path) {
          yield* ensureFree(project.projectId, input.path, from)
          yield* ensureFolders(project, parentFolder(input.path))
          yield* fs
            .rename(docFile(project, from), docFile(project, input.path))
            .pipe(Effect.mapError(failed(`move failed: ${from}`)))
          yield* db
            .update(docIndex)
            .set({ path: input.path })
            .where(
              and(
                eq(docIndex.projectId, project.projectId),
                eq(docIndex.docId, id)
              )
            )
            .pipe(Effect.orDie)
        }
        const file = docFile(project, input.path)
        return yield* toDoc(id, input.path, file, yield* readFile(file))
      })
    )
  })

  const remove = Effect.fn("Docs.remove")(function* (id: DocId) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        const docPath = yield* indexedDoc(project.projectId, id)
        yield* fs
          .remove(docFile(project, docPath), { force: true })
          .pipe(Effect.mapError(failed(`remove failed: ${docPath}`)))
        yield* db
          .delete(docIndex)
          .where(
            and(
              eq(docIndex.projectId, project.projectId),
              eq(docIndex.docId, id)
            )
          )
          .pipe(Effect.orDie)
      })
    )
  })

  const createFolder = Effect.fn("Docs.createFolder")(function* (
    input: DocFolderInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        yield* ensureFree(project.projectId, input.path, null)
        yield* ensureFolders(project, input.path)
      })
    )
  })

  const moveFolder = Effect.fn("Docs.moveFolder")(function* (
    input: MoveDocFolderInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        yield* indexedFolder(project.projectId, input.from)
        if (input.from === input.to) return
        if (isWithin(input.to, input.from))
          return yield* new DocConflict({ kind: "into_itself" })
        yield* ensureFree(project.projectId, input.to, input.from)
        yield* ensureFolders(project, parentFolder(input.to))
        yield* fs
          .rename(folderDir(project, input.from), folderDir(project, input.to))
          .pipe(Effect.mapError(failed(`move failed: ${input.from}`)))
        yield* db
          .update(docIndex)
          .set({
            path: sql`${input.to} || substr(${docIndex.path}, ${input.from.length + 1})`
          })
          .where(inFolder(project.projectId, input.from))
          .pipe(Effect.orDie)
      })
    )
  })

  const deleteFolder = Effect.fn("Docs.deleteFolder")(function* (
    input: DocFolderInput
  ) {
    return yield* locked((project) =>
      Effect.gen(function* () {
        yield* indexedFolder(project.projectId, input.path)
        yield* fs
          .remove(folderDir(project, input.path), {
            recursive: true,
            force: true
          })
          .pipe(Effect.mapError(failed(`remove failed: ${input.path}`)))
        yield* db
          .delete(docIndex)
          .where(inFolder(project.projectId, input.path))
          .pipe(Effect.orDie)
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
    const rows: Array<IndexRow> = []
    const seen = new Set<string>()
    for (const name of names.toSorted((a, b) => a.localeCompare(b))) {
      const relative = name.split(path.sep).join("/")
      const full = path.join(dir, name)
      const info = yield* fs
        .stat(full)
        .pipe(Effect.mapError(failed(`read failed: ${full}`)))
      if (info.type === "Directory" && isDocPath(relative)) {
        rows.push({
          projectId: project.projectId,
          kind: "folder",
          path: relative,
          docId: null
        })
        continue
      }
      const docPath = relative.slice(0, -".md".length)
      if (
        info.type !== "File" ||
        !relative.endsWith(".md") ||
        !isDocPath(docPath)
      )
        continue
      const raw = yield* readFile(full).pipe(
        Effect.catchTag("NotFound", () => Effect.succeed(null))
      )
      if (raw === null) continue
      const parsed = yield* parse(full, raw).pipe(
        Effect.tapError((error) =>
          Effect.logWarning("skipped unreadable doc", { file: full, error })
        ),
        Effect.option
      )
      if (Option.isNone(parsed)) continue
      const { data, content } = parsed.value
      const existing = isDocId(data.id) && !seen.has(data.id) ? data.id : null
      const id = existing ?? (yield* newIdNotIn(seen))
      if (existing === null)
        yield* writeFile(full, markdownFileContent({ ...data, id }, content))
      seen.add(id)
      rows.push({
        projectId: project.projectId,
        kind: "doc",
        path: docPath,
        docId: id
      })
    }
    return rows
  })

  const newIdNotIn = (seen: ReadonlySet<string>) =>
    Effect.gen(function* () {
      while (true) {
        const id = yield* newId
        if (!seen.has(id)) return id
      }
    })

  const rebuildIndex = Effect.fn("Docs.rebuildIndex")(function* (
    project: DocProject
  ) {
    return yield* locks.withLock(
      KeyedLock.LockKey.docFiles(project.orgSlug, project.slug),
      Effect.gen(function* () {
        const rows = yield* scan(project)
        yield* db
          .transaction((tx) =>
            Effect.gen(function* () {
              yield* tx
                .delete(docIndex)
                .where(eq(docIndex.projectId, project.projectId))
              for (const batch of Arr.chunksOf(rows, INSERT_BATCH))
                yield* tx.insert(docIndex).values(batch)
            })
          )
          .pipe(Effect.orDie)
        return {
          docs: rows.filter((row) => row.kind === "doc").length,
          folders: rows.filter((row) => row.kind === "folder").length
        }
      })
    )
  })

  return Docs.of({
    list,
    get,
    create,
    update,
    move,
    remove,
    createFolder,
    moveFolder,
    deleteFolder,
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
            Effect.as({ docs: 0, folders: 0 })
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
