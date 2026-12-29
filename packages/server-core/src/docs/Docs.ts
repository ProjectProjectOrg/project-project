import { Db } from "@pp/db"
import { publishedProject } from "@pp/db/projectVisibility"
import {
  attachmentReference,
  docIndex,
  docSpace,
  organization,
  projectIndex,
  user
} from "@pp/db/schema"
import { sha256Hex } from "@pp/db/sha256"
import {
  type CreateDocInput,
  type DocSpaceSummary,
  type DocTextHit,
  type DocTree,
  type PinDocInput,
  type RenameDocInput,
  type TicketTextSearchQuery,
  Doc,
  DocConflict,
  DocId,
  DocTitle,
  CurrentUser,
  Forbidden,
  NotFound,
  MAX_DOC_DEPTH,
  docSlug,
  isDocPath,
  rewriteTicketMentions
} from "@pp/shared"
import {
  and,
  count,
  eq,
  inArray,
  isNull,
  not,
  notExists,
  notInArray,
  or,
  sql
} from "drizzle-orm"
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

import {
  moveDocAttachments,
  moveDocReferences,
  reconcileMarkdown,
  setReferences
} from "../attachments/references"
import * as KeyedLock from "../locks/KeyedLock"
import {
  descriptionContent,
  markdownFileContent,
  parseMarkdownFile
} from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { moveDocPins } from "../pins/pinRows"
import { matchText, rawTextFilter, searchWords } from "../search/textMatch"
import { ensureSpaceId, findDoc } from "./docLookup"
import { docTitleFromName, parentPath, renamedUnder } from "./docPaths"
import {
  type DocAccess,
  type DocOrg,
  type DocSpace,
  isSpace,
  projectDocSpace,
  projectIdOf,
  spaceKey,
  spaceOwner,
  spaceRef
} from "./docSpace"

export type DocBody = Readonly<{ content: string; fileHash: string }>

type IndexRow = typeof docIndex.$inferSelect
type Place = Readonly<{ space: DocSpace; dir: string }>

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
const INSERT_BATCH = 500
const MAX_PATH_LENGTH = 512
const SEARCH_DEFAULT_LIMIT = 20
const SEARCH_CONCURRENCY = 16

const failed = (message: string) => (cause: unknown) =>
  new Markdown.MarkdownError({ cause, message })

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

const summary = (row: IndexRow, { space, canWrite }: DocAccess) => ({
  id: makeDocId(row.docId),
  parentId: row.parentId === null ? null : makeDocId(row.parentId),
  title: makeDocTitle(row.title),
  updatedAt: row.updatedAt,
  pinned: row.pinned,
  space: spaceRef(space),
  canWrite
})

const isDoc = (organizationId: string, id: string) =>
  and(eq(docIndex.organizationId, organizationId), eq(docIndex.docId, id))

const referenceOwner = (space: DocSpace) => ({
  orgSlug: space.orgSlug,
  organizationId: space.organizationId,
  projectId: projectIdOf(space)
})

const attachmentHome = (space: DocSpace, spaceId: string) => ({
  projectId: projectIdOf(space),
  spaceId: space.kind === "project" ? null : spaceId
})

const withPinned = (
  data: ReturnType<typeof parseMarkdownFile>["data"],
  pinned: boolean
) => {
  const { pinned: _pinned, ...rest } = data
  return pinned ? { ...rest, pinned: true } : rest
}

const underPath = (docPath: string) =>
  or(
    eq(docIndex.path, docPath),
    sql`starts_with(${docIndex.path}, ${`${docPath}/`})`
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

const inAny = (accesses: ReadonlyArray<DocAccess>) =>
  or(...accesses.map(({ space }) => isSpace(space)))

export class Docs extends Context.Service<
  Docs,
  Readonly<{
    spaces: (
      accesses: ReadonlyArray<DocAccess>
    ) => Effect.Effect<ReadonlyArray<DocSpaceSummary>>
    list: (accesses: ReadonlyArray<DocAccess>) => Effect.Effect<DocTree>
    search: (
      accesses: ReadonlyArray<DocAccess>,
      query: TicketTextSearchQuery
    ) => Effect.Effect<ReadonlyArray<DocTextHit>>
    get: (
      access: DocAccess,
      id: DocId
    ) => Effect.Effect<Doc, NotFound | Markdown.MarkdownError>
    ensureIn: (space: DocSpace, id: DocId) => Effect.Effect<void, NotFound>
    create: (
      space: DocSpace,
      input: CreateDocInput
    ) => Effect.Effect<
      Doc,
      NotFound | DocConflict | Markdown.MarkdownError,
      CurrentUser
    >
    readBody: (
      org: DocOrg,
      id: DocId
    ) => Effect.Effect<DocBody, NotFound | Markdown.MarkdownError>
    writeBody: (
      org: DocOrg,
      id: DocId,
      content: string
    ) => Effect.Effect<DocBody, NotFound | Markdown.MarkdownError>
    rename: (
      space: DocSpace,
      id: DocId,
      input: RenameDocInput
    ) => Effect.Effect<Doc, NotFound | DocConflict | Markdown.MarkdownError>
    move: (
      space: DocSpace,
      id: DocId,
      to: Readonly<{ space: DocSpace; parentId: DocId | null }>
    ) => Effect.Effect<Doc, NotFound | DocConflict | Markdown.MarkdownError>
    pin: (
      space: DocSpace,
      id: DocId,
      input: PinDocInput
    ) => Effect.Effect<Doc, NotFound | Forbidden | Markdown.MarkdownError>
    remove: (
      space: DocSpace,
      id: DocId
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError>
    rebuildIndex: (
      space: DocSpace
    ) => Effect.Effect<Readonly<{ docs: number }>, Markdown.MarkdownError>
  }>
>()("@pp/server-core/docs/Docs") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const markdown = yield* Markdown.Markdown
  const locks = yield* KeyedLock.KeyedLock

  const childrenDir = (place: Place, docPath: string) =>
    path.join(place.dir, ...docPath.split("/"))
  const docFile = (place: Place, docPath: string) =>
    `${childrenDir(place, docPath)}.md`

  const placeOf = (space: DocSpace) =>
    markdown
      .docsDir(space)
      .pipe(Effect.map((dir) => ({ space, dir }) satisfies Place))

  const within = (space: DocSpace) =>
    inArray(
      docIndex.spaceId,
      db.select({ id: docSpace.id }).from(docSpace).where(isSpace(space))
    )

  const locked = <A, E, R>(
    space: DocSpace,
    effect: (place: Place) => Effect.Effect<A, E, R>
  ) =>
    Effect.flatMap(placeOf(space), (place) =>
      locks.withLock(KeyedLock.LockKey.docFiles(space), effect(place))
    )

  const lockedAll = <A, E, R>(
    spaces: ReadonlyArray<DocSpace>,
    effect: Effect.Effect<A, E, R>
  ) =>
    [...new Set(spaces.map(KeyedLock.LockKey.docFiles))]
      .toSorted()
      .reduceRight((inner, key) => locks.withLock(key, inner), effect)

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

  const idTaken = (organizationId: string, id: DocId) =>
    db
      .select({ docId: docIndex.docId })
      .from(docIndex)
      .where(isDoc(organizationId, id))
      .pipe(
        Effect.orDie,
        Effect.map((rows) => rows.length > 0)
      )

  const unusedId = (organizationId: string) =>
    Effect.gen(function* () {
      while (true) {
        const id = yield* newId
        if (!(yield* idTaken(organizationId, id))) return id
      }
    })

  const claimId = (organizationId: string, id: DocId) =>
    Effect.flatMap(idTaken(organizationId, id), (taken) =>
      taken
        ? Effect.fail(new DocConflict({ kind: "id_taken" }))
        : Effect.succeed(id)
    )

  const indexed = (space: DocSpace, id: DocId) =>
    db
      .select()
      .from(docIndex)
      .where(and(isDoc(space.organizationId, id), within(space)))
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined ? Effect.fail(new NotFound()) : Effect.succeed(row)
        )
      )

  const ensureIn = (space: DocSpace, id: DocId) =>
    Effect.asVoid(indexed(space, id))

  // Looks again when the doc moved to another space before we got the lock.
  const lockedDoc = <A, E, R>(
    org: DocOrg,
    id: DocId,
    effect: (place: Place, row: IndexRow) => Effect.Effect<A, E, R>
  ) =>
    Effect.gen(function* () {
      while (true) {
        const { space } = yield* findDoc(db, org, id)
        const done = yield* locked(space, (place) =>
          indexed(space, id).pipe(
            Effect.option,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.succeedNone,
                onSome: (row) => Effect.asSome(effect(place, row))
              })
            )
          )
        )
        if (Option.isSome(done)) return done.value
      }
    })

  const descendants = (space: DocSpace, docPath: string) =>
    db
      .select()
      .from(docIndex)
      .where(
        and(within(space), sql`starts_with(${docIndex.path}, ${`${docPath}/`})`)
      )
      .pipe(Effect.orDie)

  const isTaken = Effect.fn("Docs.isTaken")(function* (
    place: Place,
    candidate: string
  ) {
    const [row] = yield* db
      .select({ docId: docIndex.docId })
      .from(docIndex)
      .where(
        and(
          within(place.space),
          sql`lower(${docIndex.path}) = ${candidate.toLowerCase()}`
        )
      )
      .pipe(Effect.orDie)
    if (row !== undefined) return true
    const name = candidate.slice(candidate.lastIndexOf("/") + 1).toLowerCase()
    const siblings = yield* listDir(path.dirname(docFile(place, candidate)))
    return siblings.some((each) =>
      [name, `${name}.md`].includes(each.toLowerCase())
    )
  })

  const freePath = Effect.fn("Docs.freePath")(function* (
    place: Place,
    parent: string | null,
    base: string
  ) {
    const at = (n: number) => {
      const name = n === 1 ? base : `${base}-${n}`
      return parent === null ? name : `${parent}/${name}`
    }
    let n = 1
    while (yield* isTaken(place, at(n))) n++
    return at(n)
  })

  const rehome = Effect.fn("Docs.rehome")(function* (
    docIds: ReadonlyArray<string>,
    from: Readonly<{ space: DocSpace; spaceId: string }>,
    to: Readonly<{ space: DocSpace; spaceId: string }>
  ) {
    const { organizationId } = to.space
    yield* moveDocReferences(referenceOwner(to.space), docIds)
    yield* moveDocAttachments({
      organizationId,
      docIds,
      from: attachmentHome(from.space, from.spaceId),
      to: attachmentHome(to.space, to.spaceId),
      evenShared: from.space.kind === "personal"
    })
    yield* moveDocPins({
      organizationId,
      docIds,
      from: projectIdOf(from.space),
      to: projectIdOf(to.space)
    })
  })

  const relocate = Effect.fn("Docs.relocate")(function* (
    from: Place,
    row: IndexRow,
    to: Place,
    moved: Pick<IndexRow, "spaceId" | "path" | "parentId">
  ) {
    const { organizationId } = to.space
    const below = (yield* descendants(from.space, row.path)).map((each) => ({
      ...each,
      path: renamedUnder(each.path, row.path, moved.path)
    }))
    if (!fits(moved.path, below, row.path))
      return yield* new DocConflict({ kind: "too_deep" })
    const source = childrenDir(from, row.path)
    const target = childrenDir(to, moved.path)
    const hasChildren = yield* exists(source)
    const rename = (before: string, after: string) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.dirname(after), { recursive: true })
        yield* fs.rename(`${before}.md`, `${after}.md`)
        if (hasChildren)
          yield* fs
            .rename(before, after)
            .pipe(
              Effect.onError(() =>
                fs.rename(`${after}.md`, `${before}.md`).pipe(Effect.ignore)
              )
            )
      }).pipe(Effect.mapError(failed(`move failed: ${before}`)))
    yield* rename(source, target)
    yield* db
      .transaction((tx) =>
        Effect.gen(function* () {
          yield* tx
            .update(docIndex)
            .set(moved)
            .where(isDoc(organizationId, row.docId))
          for (const each of below)
            yield* tx
              .update(docIndex)
              .set({ path: each.path, spaceId: moved.spaceId })
              .where(isDoc(organizationId, each.docId))
          if (moved.spaceId !== row.spaceId)
            yield* rehome(
              [row, ...below].map((each) => each.docId),
              { space: from.space, spaceId: row.spaceId },
              { space: to.space, spaceId: moved.spaceId }
            ).pipe(Effect.provideService(Db, db))
        })
      )
      .pipe(
        Effect.orDie,
        Effect.onError(() => rename(target, source).pipe(Effect.ignore))
      )
    return [{ ...row, ...moved }, ...below]
  })

  const qualifyTicketMentions = Effect.fn("Docs.qualifyTicketMentions")(
    function* (place: Place, row: IndexRow, projectSlug: string) {
      const file = docFile(place, row.path)
      const parsed = yield* parse(file, yield* readFile(file))
      const content = rewriteTicketMentions(parsed.content, (target) =>
        target.projectSlug === null ? { ...target, projectSlug } : null
      )
      if (content === parsed.content) return
      yield* writeFile(file, markdownFileContent(parsed.data, content))
    }
  )

  const setPinned = Effect.fn("Docs.setPinned")(function* (
    place: Place,
    row: IndexRow,
    pinned: boolean
  ) {
    const file = docFile(place, row.path)
    const parsed = yield* parse(file, yield* readFile(file))
    yield* writeFile(
      file,
      markdownFileContent(withPinned(parsed.data, pinned), parsed.content)
    )
    yield* db
      .update(docIndex)
      .set({ pinned })
      .where(isDoc(place.space.organizationId, row.docId))
      .pipe(Effect.orDie)
  })

  const readDoc = Effect.fn("Docs.readDoc")(function* (
    place: Place,
    row: IndexRow,
    canWrite = true
  ) {
    const file = docFile(place, row.path)
    const parsed = yield* parse(file, yield* readFile(file))
    return {
      ...summary(row, { space: place.space, canWrite }),
      content: descriptionContent(parsed.content),
      ...docMeta(parsed.data)
    } satisfies Doc
  })

  const rowsIn = Effect.fn("Docs.rowsIn")(function* (
    accesses: ReadonlyArray<DocAccess>
  ) {
    if (accesses.length === 0) return []
    const accessOf = new Map(
      accesses.map((access) => [spaceKey(spaceOwner(access.space)), access])
    )
    const rows = yield* db
      .select({ row: docIndex, owner: docSpace })
      .from(docIndex)
      .innerJoin(docSpace, eq(docSpace.id, docIndex.spaceId))
      .where(inAny(accesses))
      .orderBy(docIndex.title)
      .pipe(Effect.orDie)
    return rows.flatMap(({ row, owner }) => {
      const access = accessOf.get(spaceKey(owner))
      return access === undefined ? [] : [{ row, access }]
    })
  })

  const spaces = Effect.fn("Docs.spaces")(function* (
    accesses: ReadonlyArray<DocAccess>
  ) {
    if (accesses.length === 0) return []
    const counts = yield* db
      .select({
        kind: docSpace.kind,
        userId: docSpace.userId,
        projectId: docSpace.projectId,
        docs: count()
      })
      .from(docIndex)
      .innerJoin(docSpace, eq(docSpace.id, docIndex.spaceId))
      .where(inAny(accesses))
      .groupBy(docSpace.id)
      .pipe(Effect.orDie)
    const countOf = new Map(counts.map((row) => [spaceKey(row), row.docs]))
    return accesses.map(
      ({ space, canWrite }) =>
        ({
          ...spaceRef(space),
          docCount: countOf.get(spaceKey(spaceOwner(space))) ?? 0,
          canWrite
        }) satisfies DocSpaceSummary
    )
  })

  const list = Effect.fn("Docs.list")(function* (
    accesses: ReadonlyArray<DocAccess>
  ) {
    const rows = yield* rowsIn(accesses)
    return {
      docs: rows.map(({ row, access }) => summary(row, access))
    } satisfies DocTree
  })

  const search = Effect.fn("Docs.search")(function* (
    accesses: ReadonlyArray<DocAccess>,
    query: TicketTextSearchQuery
  ) {
    const words = searchWords(query.q)
    const mayMatch = rawTextFilter(words)
    const rows = yield* rowsIn(accesses)
    const hits = yield* Effect.forEach(
      rows,
      ({ row, access }) =>
        Effect.gen(function* () {
          const file = docFile(yield* placeOf(access.space), row.path)
          const raw = yield* readFile(file)
          if (!mayMatch(raw)) return []
          const { data, content } = yield* parse(file, raw)
          if (data.id !== row.docId) return []
          const match = matchText({ title: row.title, body: content }, words)
          return match === null ? [] : [{ row, access, match }]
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
      .map(({ row, access, match }) => {
        const { id, title, space } = summary(row, access)
        return match.where === "title"
          ? ({
              id,
              title,
              space,
              match: { where: "title" }
            } satisfies DocTextHit)
          : ({
              id,
              title,
              space,
              match: { where: "content", snippet: match.snippet }
            } satisfies DocTextHit)
      })
  })

  const get = Effect.fn("Docs.get")(function* (
    { space, canWrite }: DocAccess,
    id: DocId
  ) {
    return yield* locked(space, (place) =>
      Effect.flatMap(indexed(space, id), (row) => readDoc(place, row, canWrite))
    )
  })

  const create = Effect.fn("Docs.create")(function* (
    space: DocSpace,
    input: CreateDocInput
  ) {
    return yield* locked(space, (place) =>
      Effect.gen(function* () {
        const id =
          input.id === undefined
            ? yield* unusedId(space.organizationId)
            : yield* claimId(space.organizationId, input.id)
        const parent =
          input.parentId === null
            ? null
            : (yield* indexed(space, input.parentId)).path
        const docPath = yield* freePath(place, parent, docSlug(input.title))
        if (!fits(docPath, []))
          return yield* new DocConflict({ kind: "too_deep" })
        const file = docFile(place, docPath)
        const spaceId = yield* ensureSpaceId(db, space)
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
            organizationId: space.organizationId,
            spaceId,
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
          referenceOwner(space),
          { kind: "doc", id },
          input.content
        )
        return {
          id,
          parentId: input.parentId,
          title: input.title,
          content: descriptionContent(input.content),
          pinned: false,
          space: spaceRef(space),
          canWrite: true,
          createdBy,
          createdAt: now,
          updatedAt: now
        } satisfies Doc
      })
    )
  })

  const readBody = Effect.fn("Docs.readBody")(function* (
    org: DocOrg,
    id: DocId
  ) {
    return yield* lockedDoc(org, id, (place, row) =>
      Effect.gen(function* () {
        const file = docFile(place, row.path)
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
    org: DocOrg,
    id: DocId,
    content: string
  ) {
    return yield* lockedDoc(org, id, (place, row) =>
      Effect.gen(function* () {
        const file = docFile(place, row.path)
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
          .where(isDoc(org.organizationId, id))
          .pipe(Effect.orDie)
        yield* writeFile(file, raw)
        yield* reconcileMarkdown(
          db,
          referenceOwner(place.space),
          { kind: "doc", id },
          content
        )
        const body = descriptionContent(content)
        return { content: body, fileHash: sha256Hex(body) } satisfies DocBody
      })
    )
  })

  const rename = Effect.fn("Docs.rename")(function* (
    space: DocSpace,
    id: DocId,
    input: RenameDocInput
  ) {
    return yield* locked(space, (place) =>
      Effect.gen(function* () {
        const row = yield* indexed(space, id)
        if (row.title === input.title) return yield* readDoc(place, row)
        const slug = docSlug(input.title)
        const name = row.path.slice(row.path.lastIndexOf("/") + 1)
        const keepsName = new RegExp(`^${slug}(-\\d+)?$`).test(name)
        const to = keepsName
          ? row.path
          : yield* freePath(place, parentPath(row.path), slug)
        const file = docFile(place, to)
        if (to !== row.path)
          yield* relocate(place, row, place, {
            path: to,
            parentId: row.parentId,
            spaceId: row.spaceId
          })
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
          .where(isDoc(space.organizationId, id))
          .pipe(Effect.orDie)
        return yield* readDoc(place, { ...row, path: to, title: input.title })
      })
    )
  })

  const move = Effect.fn("Docs.move")(function* (
    space: DocSpace,
    id: DocId,
    to: Readonly<{ space: DocSpace; parentId: DocId | null }>
  ) {
    const from = yield* placeOf(space)
    const target = yield* placeOf(to.space)
    const crosses = from.dir !== target.dir
    return yield* lockedAll(
      [space, to.space],
      Effect.gen(function* () {
        const row = yield* indexed(space, id)
        if (!crosses && to.parentId === row.parentId)
          return yield* readDoc(from, row)
        const parent =
          to.parentId === null
            ? null
            : (yield* indexed(to.space, to.parentId)).path
        if (
          !crosses &&
          parent !== null &&
          (parent === row.path || parent.startsWith(`${row.path}/`))
        )
          return yield* new DocConflict({ kind: "into_itself" })
        const name = row.path.slice(row.path.lastIndexOf("/") + 1)
        const moved = {
          path: yield* freePath(target, parent, name),
          parentId: to.parentId,
          spaceId: crosses ? yield* ensureSpaceId(db, to.space) : row.spaceId
        }
        const rows = yield* relocate(from, row, target, moved)
        if (crosses && space.kind === "project")
          yield* Effect.forEach(
            rows,
            (each) => qualifyTicketMentions(target, each, space.slug),
            { discard: true }
          )
        const unpins = to.space.kind === "personal"
        yield* Effect.forEach(
          rows.filter((each) => unpins && each.pinned),
          (each) => setPinned(target, each, false),
          { discard: true }
        )
        return yield* readDoc(target, {
          ...row,
          ...moved,
          pinned: row.pinned && !unpins
        })
      })
    )
  })

  const pin = Effect.fn("Docs.pin")(function* (
    space: DocSpace,
    id: DocId,
    input: PinDocInput
  ) {
    if (space.kind === "personal") return yield* new Forbidden()
    return yield* locked(space, (place) =>
      Effect.gen(function* () {
        const row = yield* indexed(space, id)
        yield* setPinned(place, row, input.pinned)
        return yield* readDoc(place, { ...row, pinned: input.pinned })
      })
    )
  })

  const remove = Effect.fn("Docs.remove")(function* (
    space: DocSpace,
    id: DocId
  ) {
    return yield* locked(space, (place) =>
      Effect.gen(function* () {
        const row = yield* indexed(space, id)
        const below = yield* descendants(space, row.path)
        const paths = [row.path, ...below.map((each) => each.path)].toSorted(
          (a, b) => b.split("/").length - a.split("/").length
        )
        yield* Effect.gen(function* () {
          for (const docPath of paths) {
            yield* fs.remove(docFile(place, docPath), { force: true })
            const dir = childrenDir(place, docPath)
            if ((yield* exists(dir)) && (yield* listDir(dir)).length === 0)
              yield* fs.remove(dir, { recursive: true })
          }
        }).pipe(Effect.mapError(failed(`remove failed: ${row.path}`)))
        yield* db
          .delete(docIndex)
          .where(and(within(space), underPath(row.path)))
          .pipe(Effect.orDie)
        yield* Effect.forEach(
          [id, ...below.map((each) => each.docId)],
          (docId) =>
            setReferences(
              db,
              referenceOwner(space),
              { kind: "doc", id: docId },
              []
            ),
          { discard: true }
        )
      })
    )
  })

  // An id whose file elsewhere is gone belongs to a doc moved here by hand.
  const elsewhere = Effect.fn("Docs.elsewhere")(function* (
    space: DocSpace,
    ids: ReadonlyArray<DocId>
  ) {
    const found = yield* Effect.forEach(
      Arr.chunksOf(ids, INSERT_BATCH),
      (some) =>
        db
          .select({ docId: docIndex.docId })
          .from(docIndex)
          .where(
            and(
              eq(docIndex.organizationId, space.organizationId),
              inArray(docIndex.docId, some),
              not(within(space))
            )
          )
          .pipe(Effect.orDie)
    )
    return yield* Effect.forEach(found.flat(), ({ docId }) =>
      Effect.gen(function* () {
        const { row, space: other } = yield* findDoc(
          db,
          space,
          makeDocId(docId)
        )
        const file = docFile(yield* placeOf(other), row.path)
        return { row, space: other, gone: !(yield* exists(file)) }
      })
    ).pipe(Effect.mapError(failed("doc lookup failed")))
  })

  const scan = Effect.fn("Docs.scan")(function* (place: Place) {
    const { space, dir } = place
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
          docFile(place, folder),
          markdownFileContent(
            { id: yield* newId, title: docTitleFromName(name) },
            ""
          )
        )
        files.add(folder)
      }

    const previous = yield* db
      .select({ docId: docIndex.docId, path: docIndex.path })
      .from(docIndex)
      .where(within(space))
      .pipe(Effect.orDie)
    const pathOf = new Map(previous.map((row) => [row.docId, row.path]))
    const idAt = new Map(previous.map((row) => [row.path, row.docId]))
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
      const file = docFile(place, docPath)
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

    const others = yield* elsewhere(
      space,
      entries.flatMap(({ data }) => (isDocId(data.id) ? [data.id] : []))
    )
    const taken = new Set(
      others.flatMap(({ row, gone }) => (gone ? [] : [row.docId]))
    )
    const isUsable = (id: unknown): id is DocId => isDocId(id) && !taken.has(id)
    const owners = new Map<string, string>()
    for (const entry of entries)
      if (isUsable(entry.data.id) && pathOf.get(entry.data.id) === entry.path)
        owners.set(entry.data.id, entry.path)
    for (const entry of entries)
      if (isUsable(entry.data.id) && !owners.has(entry.data.id))
        owners.set(entry.data.id, entry.path)

    const idFor = Effect.fnUntraced(function* (
      entry: (typeof entries)[number]
    ) {
      if (isUsable(entry.data.id) && owners.get(entry.data.id) === entry.path)
        return entry.data.id
      const before = idAt.get(entry.path)
      if (isDocId(before) && !owners.has(before)) return before
      while (true) {
        const id = yield* unusedId(space.organizationId)
        if (!owners.has(id)) return id
      }
    })

    const ids = new Map<string, DocId>()
    const rows: Array<Omit<typeof docIndex.$inferInsert, "spaceId">> = []
    const bodies: Array<Readonly<{ id: DocId; content: string }>> = []
    for (const entry of entries) {
      const id = yield* idFor(entry)
      const name = entry.path.slice(entry.path.lastIndexOf("/") + 1)
      const title = isDocTitle(entry.data.title)
        ? entry.data.title
        : docTitleFromName(name)
      if (id !== entry.data.id || title !== entry.data.title)
        yield* writeFile(
          docFile(place, entry.path),
          markdownFileContent({ ...entry.data, id, title }, entry.content)
        )
      ids.set(entry.path, id)
      owners.set(id, entry.path)
      const parent = parentPath(entry.path)
      rows.push({
        organizationId: space.organizationId,
        docId: id,
        parentId: parent === null ? null : (ids.get(parent) ?? null),
        title,
        path: entry.path,
        updatedAt: docMeta(entry.data).updatedAt,
        pinned: space.kind !== "personal" && entry.data.pinned === true
      })
      bodies.push({ id, content: entry.content })
    }
    return { rows, bodies, arrived: others.filter(({ gone }) => gone) }
  })

  const rebuildIndex = Effect.fn("Docs.rebuildIndex")(function* (
    space: DocSpace
  ) {
    return yield* locked(space, (place) =>
      Effect.gen(function* () {
        const { rows, bodies, arrived } = yield* scan(place)
        yield* db
          .transaction((tx) =>
            Effect.gen(function* () {
              const ids = rows.map((row) => row.docId)
              yield* tx
                .delete(docIndex)
                .where(
                  and(
                    within(space),
                    ids.length === 0
                      ? undefined
                      : notInArray(docIndex.docId, ids)
                  )
                )
              if (rows.length === 0) return
              const spaceId = yield* ensureSpaceId(db, space)
              // Parked first, so docs that swap paths don't trip the unique path index.
              yield* tx
                .update(docIndex)
                .set({ path: sql`'#rebuild/' || ${docIndex.docId}` })
                .where(eq(docIndex.spaceId, spaceId))
              for (const batch of Arr.chunksOf(rows, INSERT_BATCH))
                yield* tx
                  .insert(docIndex)
                  .values(batch.map((row) => ({ ...row, spaceId })))
                  .onConflictDoUpdate({
                    target: [docIndex.organizationId, docIndex.docId],
                    set: {
                      spaceId: sql`excluded.space_id`,
                      parentId: sql`excluded.parent_id`,
                      title: sql`excluded.title`,
                      path: sql`excluded.path`,
                      updatedAt: sql`excluded.updated_at`,
                      pinned: sql`excluded.pinned`
                    }
                  })
              for (const { row, space: from } of arrived)
                yield* rehome(
                  [row.docId],
                  { space: from, spaceId: row.spaceId },
                  { space, spaceId }
                ).pipe(Effect.provideService(Db, db))
            })
          )
          .pipe(Effect.orDie)
        const owner = referenceOwner(space)
        const gone = yield* db
          .selectDistinct({ id: attachmentReference.holderId })
          .from(attachmentReference)
          .where(
            and(
              eq(attachmentReference.organizationId, owner.organizationId),
              owner.projectId === null
                ? isNull(attachmentReference.projectId)
                : eq(attachmentReference.projectId, owner.projectId),
              eq(attachmentReference.holderKind, "doc"),
              notExists(
                db
                  .select({ docId: docIndex.docId })
                  .from(docIndex)
                  .where(
                    and(
                      eq(docIndex.organizationId, owner.organizationId),
                      eq(docIndex.docId, attachmentReference.holderId)
                    )
                  )
              )
            )
          )
          .pipe(Effect.orDie)
        yield* Effect.forEach(
          gone,
          (row) => setReferences(db, owner, { kind: "doc", id: row.id }, []),
          { discard: true }
        )
        yield* Effect.forEach(
          bodies,
          (body) =>
            reconcileMarkdown(
              db,
              owner,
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
    spaces,
    ensureIn,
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

const everySpace = Effect.gen(function* () {
  const db = yield* Db
  const markdown = yield* Markdown.Markdown
  const orgs = yield* db
    .select({ orgSlug: organization.slug, organizationId: organization.id })
    .from(organization)
    .pipe(Effect.orDie)
  const projects = yield* db
    .select({
      orgSlug: organization.slug,
      organizationId: organization.id,
      projectId: projectIndex.id,
      slug: projectIndex.slug
    })
    .from(projectIndex)
    .innerJoin(organization, eq(organization.id, projectIndex.organizationId))
    .where(publishedProject())
    .pipe(Effect.orDie)
  const indexed = yield* db
    .select({
      organizationId: docSpace.organizationId,
      userId: docSpace.userId
    })
    .from(docSpace)
    .where(eq(docSpace.kind, "personal"))
    .pipe(Effect.orDie)
  const known = new Set(
    (yield* db.select({ id: user.id }).from(user).pipe(Effect.orDie)).map(
      (row) => row.id
    )
  )
  const personal = yield* Effect.forEach(orgs, (org) =>
    markdown.listPersonalDocOwners(org.orgSlug).pipe(
      Effect.catch((cause) =>
        Effect.logError("personal docs could not be listed", cause).pipe(
          Effect.annotateLogs({ orgSlug: org.orgSlug }),
          Effect.as<ReadonlyArray<string>>([])
        )
      ),
      Effect.map((onDisk) => {
        const owners = new Set(onDisk.filter((id) => known.has(id)))
        for (const { organizationId, userId } of indexed)
          if (organizationId === org.organizationId && userId !== null)
            owners.add(userId)
        return [...owners].map(
          (userId) => ({ ...org, kind: "personal", userId }) satisfies DocSpace
        )
      })
    )
  )
  return [
    ...projects.map(projectDocSpace),
    ...orgs.map((org) => ({ ...org, kind: "general" }) satisfies DocSpace),
    ...personal.flat()
  ]
})

export const rebuildAllDocIndexes = Effect.gen(function* () {
  const docs = yield* Docs
  const spaces = yield* everySpace
  const counts = yield* Effect.forEach(
    spaces,
    (space) =>
      docs.rebuildIndex(space).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("doc index rebuild failed", cause).pipe(
            Effect.annotateLogs({
              orgSlug: space.orgSlug,
              space: spaceKey(spaceOwner(space))
            }),
            Effect.as({ docs: 0 })
          )
        )
      ),
    { concurrency: 1 }
  )
  yield* Effect.logInfo("doc index rebuild complete", {
    spaces: spaces.length,
    docs: counts.reduce((total, count) => total + count.docs, 0)
  })
})

export const DocIndexRebuildLive = Layer.effectDiscard(
  Effect.forkScoped(rebuildAllDocIndexes)
)
