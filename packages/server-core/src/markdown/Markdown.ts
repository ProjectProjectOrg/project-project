import {
  ContentHash,
  NotFound,
  LIBRARY_KEY_MAX_LENGTH,
  TicketId
} from "@pp/shared"
import * as Config from "effect/Config"
import * as Context from "effect/Context"
import { SecureRandom } from "effect/crypto"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"

import { splitDescriptionAndCommentsRegion } from "../comments/comments-region"
import type { DocSpace } from "../docs/docSpace"
import { type FileCache, createFileCache } from "./fileCache"
import {
  contentHash,
  descriptionContent,
  markdownFileContent,
  MAX_DESCRIPTION_SNAPSHOT_BYTES,
  parseMarkdownFile,
  ticketFileBody
} from "./fileContent"

export class MarkdownError extends Data.TaggedError("MarkdownError")<{
  readonly cause: unknown
  readonly message: string
}> {}

export class TicketIdTaken extends Data.TaggedError("TicketIdTaken")<{}> {}

export class GroupIdTaken extends Data.TaggedError("GroupIdTaken")<{}> {}

export type ParsedMarkdown = Readonly<{
  data: Record<string, unknown>
  body: string
}>

export type TicketParts = Readonly<{
  data: Record<string, unknown>
  description: string
  region: string
}>

export type LibraryKind = "blocks" | "types" | "views"

export type LibraryFile = Readonly<{ key: string; content: string }>

export class Markdown extends Context.Service<
  Markdown,
  Readonly<{
    root: string
    projectDir: (orgSlug: string, slug: string) => string
    docsDir: (space: DocSpace) => Effect.Effect<string, MarkdownError>
    listPersonalDocOwners: (
      orgSlug: string
    ) => Effect.Effect<ReadonlyArray<string>, MarkdownError>
    readProjectFile: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<ParsedMarkdown, NotFound | MarkdownError>
    readProjectFileRaw: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<
      { path: string; content: string },
      NotFound | MarkdownError
    >
    writeProjectFile: (
      orgSlug: string,
      slug: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, MarkdownError>
    removeProjectDir: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<void, MarkdownError>
    readTicketFile: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<ParsedMarkdown, NotFound | MarkdownError>
    readTicketParts: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<TicketParts, NotFound | MarkdownError>
    readTicketFileRaw: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<
      { path: string; content: string },
      NotFound | MarkdownError
    >
    createTicketFile: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, MarkdownError | TicketIdTaken>
    writeTicketFile: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, MarkdownError>
    writeTicketFileRaw: (
      orgSlug: string,
      slug: string,
      id: string,
      content: string
    ) => Effect.Effect<void, MarkdownError>
    writeTicketWithRegion: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      description: string,
      region: string
    ) => Effect.Effect<void, MarkdownError>
    removeTicketFile: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<void, NotFound | MarkdownError>
    listTicketIds: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<ReadonlyArray<string>, MarkdownError>
    scanTicketFiles: <Id extends string, A>(
      orgSlug: string,
      slug: string,
      ids: ReadonlyArray<Id>,
      select: (id: Id, content: string) => A | null
    ) => Effect.Effect<ReadonlyArray<A>, MarkdownError>
    readGroupFile: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<ParsedMarkdown, NotFound | MarkdownError>
    readGroupFileRaw: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<
      { path: string; content: string },
      NotFound | MarkdownError
    >
    createGroupFile: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, MarkdownError | GroupIdTaken>
    writeGroupFile: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, MarkdownError>
    writeGroupFileIfExists: (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) => Effect.Effect<void, NotFound | MarkdownError>
    removeGroupFile: (
      orgSlug: string,
      slug: string,
      id: string
    ) => Effect.Effect<void, NotFound | MarkdownError>
    listGroupIds: (
      orgSlug: string,
      slug: string
    ) => Effect.Effect<ReadonlyArray<string>, MarkdownError>
    libraryDir: (
      orgSlug: string,
      projectSlug: string | null,
      kind: LibraryKind
    ) => string
    listLibraryFiles: (
      orgSlug: string,
      projectSlug: string | null,
      kind: LibraryKind
    ) => Effect.Effect<ReadonlyArray<LibraryFile>, MarkdownError>
    writeLibraryFile: (
      orgSlug: string,
      projectSlug: string | null,
      kind: LibraryKind,
      key: string,
      content: string
    ) => Effect.Effect<void, MarkdownError>
    readOrgLibraryFile: (
      orgSlug: string
    ) => Effect.Effect<string | null, MarkdownError>
    writeOrgLibraryFile: (
      orgSlug: string,
      content: string
    ) => Effect.Effect<void, MarkdownError>
    removeOrgLibraryFile: (
      orgSlug: string
    ) => Effect.Effect<void, MarkdownError>
    removeLibraryFile: (
      orgSlug: string,
      projectSlug: string | null,
      kind: LibraryKind,
      key: string
    ) => Effect.Effect<boolean, MarkdownError>
    listOrgSlugs: () => Effect.Effect<ReadonlyArray<string>, MarkdownError>
    listProjectSlugs: (
      orgSlug: string
    ) => Effect.Effect<ReadonlyArray<string>, MarkdownError>
    listLegacyTemplateFiles: (
      orgSlug: string,
      projectSlug: string | null
    ) => Effect.Effect<ReadonlyArray<LibraryFile>, MarkdownError>
    removeLegacyTemplatesDir: (
      orgSlug: string,
      projectSlug: string | null
    ) => Effect.Effect<boolean, MarkdownError>
    saveDescriptionSnapshot: (
      orgSlug: string,
      slug: string,
      body: string
    ) => Effect.Effect<ContentHash, MarkdownError>
    readDescriptionSnapshot: (
      orgSlug: string,
      slug: string,
      hash: string
    ) => Effect.Effect<string, NotFound | MarkdownError>
    existingDescriptionSnapshots: (
      orgSlug: string,
      slug: string,
      hashes: ReadonlyArray<string>
    ) => Effect.Effect<ReadonlySet<string>, MarkdownError>
    copyDescriptionSnapshots: (
      fromOrgSlug: string,
      fromSlug: string,
      toOrgSlug: string,
      toSlug: string,
      hashes: ReadonlyArray<string>,
      rewrite?: (body: string) => string
    ) => Effect.Effect<ReadonlyMap<string, ContentHash>, MarkdownError>
    removeDescriptionSnapshots: (
      orgSlug: string,
      slug: string,
      hashes: ReadonlyArray<string>
    ) => Effect.Effect<void, MarkdownError>
  }>
>()("@pp/server-core/markdown/Markdown") {}

const SAFE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

const SAFE_USER_ID = /^[A-Za-z0-9_-]+$/

const LEGACY_TEMPLATES_FOLDER = "templates"

const FILE_CACHE_CAPACITY = 2_000

const fileStamp = (info: FileSystem.File.Info) =>
  Option.match(info.mtime, {
    onNone: () => undefined,
    onSome: (mtime) =>
      `${Option.getOrElse(info.ino, () => "")}:${mtime.getTime()}:${info.size}`
  })

function ensureSafeSlug(slug: string) {
  if (!SAFE_SLUG.test(slug)) {
    return Effect.fail(
      new MarkdownError({ cause: undefined, message: `unsafe slug: ${slug}` })
    )
  }
  return Effect.void
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const random = yield* SecureRandom.SecureRandom
  const root = yield* Config.String("PROJECTS_DIR")
  const absoluteRoot = path.isAbsolute(root)
    ? root
    : path.resolve(process.cwd(), root)

  yield* fs.makeDirectory(absoluteRoot, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new MarkdownError({
          cause,
          message: "failed to create projects dir"
        })
    )
  )

  const documents = createFileCache<ParsedMarkdown>(FILE_CACHE_CAPACITY)
  const libraryFiles = createFileCache<LibraryFile>(FILE_CACHE_CAPACITY)

  const forget = (target: string) => {
    const matches = (file: string) =>
      file === target || file.startsWith(`${target}${path.sep}`)
    documents.invalidate(matches)
    libraryFiles.invalidate(matches)
  }

  const forgetting =
    (target: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.ensuring(Effect.sync(() => forget(target))))

  const cachedRead = <A, E>(
    cache: FileCache<A>,
    file: string,
    load: Effect.Effect<A, E>
  ) =>
    Effect.gen(function* () {
      const since = cache.epoch()
      const stamp = fileStamp(yield* fs.stat(file))
      const hit = stamp === undefined ? undefined : cache.lookup(file, stamp)
      if (hit !== undefined) return hit.value
      const value = yield* load
      if (stamp !== undefined) cache.store(file, stamp, value, since)
      return value
    })

  const readFailed =
    (file: string) => (cause: Effect.Error<ReturnType<typeof fs.stat>>) =>
      Match.value(cause.reason).pipe(
        Match.tag("NotFound", () => new NotFound()),
        Match.orElse(
          () => new MarkdownError({ cause, message: `read failed: ${file}` })
        )
      )

  const loadParsedFile = (file: string) =>
    fs.readFileString(file, "utf8").pipe(
      Effect.mapError(readFailed(file)),
      Effect.flatMap((raw) =>
        Effect.try({
          try: () => parseMarkdownFile(raw),
          catch: (cause) =>
            new MarkdownError({ cause, message: `parse failed: ${file}` })
        })
      ),
      Effect.map(
        (parsed) =>
          ({ data: parsed.data, body: parsed.content }) satisfies ParsedMarkdown
      )
    )

  const readParsedFile = (file: string) =>
    cachedRead(documents, file, loadParsedFile(file)).pipe(
      Effect.catchTag("PlatformError", (cause) =>
        Effect.fail(readFailed(file)(cause))
      )
    )

  const projectDir = (orgSlug: string, slug: string) =>
    path.join(absoluteRoot, "orgs", orgSlug, "projects", slug)

  const projectFilePath = (orgSlug: string, slug: string) =>
    path.join(projectDir(orgSlug, slug), "project.md")

  const ensureSafeOrgAndProject = (orgSlug: string, slug: string) =>
    Effect.gen(function* () {
      yield* ensureSafeSlug(orgSlug)
      yield* ensureSafeSlug(slug)
    })

  const personalDir = (orgSlug: string) =>
    path.join(absoluteRoot, "personal", orgSlug)

  const docsDir = Effect.fn("Markdown.docsDir")(function* (space: DocSpace) {
    yield* ensureSafeSlug(space.orgSlug)
    if (space.kind === "general")
      return path.join(absoluteRoot, "orgs", space.orgSlug, "docs")
    if (space.kind === "project") {
      yield* ensureSafeSlug(space.slug)
      return path.join(projectDir(space.orgSlug, space.slug), "docs")
    }
    if (!SAFE_USER_ID.test(space.userId))
      return yield* new MarkdownError({
        cause: undefined,
        message: `unsafe user id: ${space.userId}`
      })
    return path.join(personalDir(space.orgSlug), space.userId, "docs")
  })

  const readProjectFile = Effect.fn("Markdown.readProjectFile")(function* (
    orgSlug: string,
    slug: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    return yield* readParsedFile(projectFilePath(orgSlug, slug))
  })

  const readProjectFileRaw = Effect.fn("Markdown.readProjectFileRaw")(
    function* (orgSlug: string, slug: string) {
      yield* ensureSafeOrgAndProject(orgSlug, slug)
      const file = projectFilePath(orgSlug, slug)
      const content = yield* fs
        .readFileString(file, "utf8")
        .pipe(Effect.mapError(readFailed(file)))
      return {
        path: `orgs/${orgSlug}/projects/${slug}/project.md`,
        content
      }
    }
  )

  const writeProjectFile = Effect.fn("Markdown.writeProjectFile")(function* (
    orgSlug: string,
    slug: string,
    frontmatter: Record<string, unknown>,
    body: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const file = projectFilePath(orgSlug, slug)
    const dir = path.dirname(file)
    const content = markdownFileContent(frontmatter, body)
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) =>
            new MarkdownError({ cause, message: `write failed: ${file}` })
        )
      )
    yield* fs.writeFileString(file, content).pipe(
      Effect.mapError(
        (cause) =>
          new MarkdownError({ cause, message: `write failed: ${file}` })
      ),
      forgetting(file)
    )
  })

  const removeProjectDir = Effect.fn("Markdown.removeProjectDir")(function* (
    orgSlug: string,
    slug: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const dir = projectDir(orgSlug, slug)
    yield* fs.remove(dir, { recursive: true, force: true }).pipe(
      Effect.mapError(
        (cause) =>
          new MarkdownError({ cause, message: `remove failed: ${dir}` })
      ),
      forgetting(dir)
    )
  })

  const isSafeTicketId = Schema.is(TicketId)
  const ensureSafeId = (id: string) =>
    isSafeTicketId(id)
      ? Effect.void
      : Effect.fail(
          new MarkdownError({
            cause: undefined,
            message: `unsafe ticket id: ${id}`
          })
        )

  const ticketsDir = (orgSlug: string, slug: string) =>
    path.join(projectDir(orgSlug, slug), "tickets")

  const ticketFilePath = (orgSlug: string, slug: string, id: string) =>
    path.join(ticketsDir(orgSlug, slug), `${id}.md`)

  const ticketTemporaryFile = (file: string) =>
    random
      .uuidV4()
      .pipe(
        Effect.map((id) =>
          path.join(path.dirname(file), `.${path.basename(file)}.${id}.tmp`)
        )
      )

  const readTicketFile = Effect.fn("Markdown.readTicketFile")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeId(id)
    return yield* loadParsedFile(ticketFilePath(orgSlug, slug, id))
  })

  const readTicketParts = Effect.fn("Markdown.readTicketParts")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    const file = yield* readTicketFile(orgSlug, slug, id)
    const { description, region } = splitDescriptionAndCommentsRegion(file.body)
    return { data: file.data, description, region }
  })

  const readTicketFileRaw = Effect.fn("Markdown.readTicketFileRaw")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeId(id)
    const file = ticketFilePath(orgSlug, slug, id)
    const content = yield* fs
      .readFileString(file, "utf8")
      .pipe(Effect.mapError(readFailed(file)))
    return {
      path: `orgs/${orgSlug}/projects/${slug}/tickets/${id}.md`,
      content
    }
  })

  const scanTicketFiles = Effect.fn("Markdown.scanTicketFiles")(function* <
    Id extends string,
    A
  >(
    orgSlug: string,
    slug: string,
    ids: ReadonlyArray<Id>,
    select: (id: Id, content: string) => A | null
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const files = yield* Effect.forEach(
      ids.filter((id) => isSafeTicketId(id)),
      (id) => {
        const file = ticketFilePath(orgSlug, slug, id)
        return fs.readFileString(file, "utf8").pipe(
          Effect.map((content) => select(id, content)),
          Effect.catch((cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.succeed(null)
              : Effect.fail(
                  new MarkdownError({
                    cause,
                    message: `read failed: ${file}`
                  })
                )
          )
        )
      },
      { concurrency: 64 }
    )
    const selected = files.filter((file) => file !== null)
    yield* Effect.annotateCurrentSpan({
      files: files.length,
      selected: selected.length
    })
    return selected
  })

  const createTicketFile = Effect.fn("Markdown.createTicketFile")(function* (
    orgSlug: string,
    slug: string,
    id: string,
    frontmatter: Record<string, unknown>,
    body: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeId(id)
    const file = ticketFilePath(orgSlug, slug, id)
    const dir = path.dirname(file)
    const content = markdownFileContent(frontmatter, body)
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) =>
            new MarkdownError({ cause, message: `create failed: ${file}` })
        )
      )
    const temporary = yield* ticketTemporaryFile(file)
    yield* Effect.gen(function* () {
      yield* fs.writeFileString(temporary, content, { flag: "wx" }).pipe(
        Effect.mapError(
          (cause) =>
            new MarkdownError({
              cause,
              message: `create failed: ${file}`
            })
        )
      )
      yield* fs.link(temporary, file).pipe(
        Effect.mapError((cause) =>
          Match.value(cause.reason).pipe(
            Match.tag("AlreadyExists", () => new TicketIdTaken()),
            Match.orElse(
              () =>
                new MarkdownError({
                  cause,
                  message: `create failed: ${file}`
                })
            )
          )
        )
      )
    }).pipe(
      Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore))
    )
  })

  const writeTicketContent = Effect.fnUntraced(function* (
    orgSlug: string,
    slug: string,
    id: string,
    content: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeId(id)
    const file = ticketFilePath(orgSlug, slug, id)
    const temporary = yield* ticketTemporaryFile(file)
    yield* Effect.gen(function* () {
      yield* fs
        .writeFileString(temporary, content, { flag: "wx" })
        .pipe(
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `write failed: ${file}` })
          )
        )
      yield* fs
        .rename(temporary, file)
        .pipe(
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `write failed: ${file}` })
          )
        )
    }).pipe(
      Effect.ensuring(fs.remove(temporary, { force: true }).pipe(Effect.ignore))
    )
  })

  const writeTicketFile = Effect.fn("Markdown.writeTicketFile")(function* (
    orgSlug: string,
    slug: string,
    id: string,
    frontmatter: Record<string, unknown>,
    body: string
  ) {
    return yield* writeTicketContent(
      orgSlug,
      slug,
      id,
      markdownFileContent(frontmatter, body)
    )
  })

  const writeTicketFileRaw = Effect.fn("Markdown.writeTicketFileRaw")(
    function* (orgSlug: string, slug: string, id: string, content: string) {
      return yield* writeTicketContent(orgSlug, slug, id, content)
    }
  )

  const writeTicketWithRegion = Effect.fn("Markdown.writeTicketWithRegion")(
    function* (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      description: string,
      region: string
    ) {
      return yield* writeTicketFile(
        orgSlug,
        slug,
        id,
        frontmatter,
        ticketFileBody(description, region)
      )
    }
  )

  const removeTicketFile = Effect.fn("Markdown.removeTicketFile")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeId(id)
    const file = ticketFilePath(orgSlug, slug, id)
    yield* fs.remove(file).pipe(
      Effect.mapError((cause) =>
        Match.value(cause.reason).pipe(
          Match.tag("NotFound", () => new NotFound()),
          Match.orElse(
            () =>
              new MarkdownError({
                cause,
                message: `remove failed: ${file}`
              })
          )
        )
      )
    )
  })

  const listTicketIds = Effect.fn("Markdown.listTicketIds")(function* (
    orgSlug: string,
    slug: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const dir = ticketsDir(orgSlug, slug)
    const entries = yield* fs.readDirectory(dir).pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed<ReadonlyArray<string>>([])
      ),
      Effect.mapError(
        (cause) =>
          new MarkdownError({
            cause,
            message: `list failed: ${dir}`
          })
      )
    )
    return entries
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .filter(isSafeTicketId)
  })

  const SAFE_GROUP_ID = /^G-[1-9][0-9]*$/
  const ensureSafeGroupId = (id: string) =>
    SAFE_GROUP_ID.test(id)
      ? Effect.void
      : Effect.fail(
          new MarkdownError({
            cause: undefined,
            message: `unsafe group id: ${id}`
          })
        )

  const groupsDir = (orgSlug: string, slug: string) =>
    path.join(projectDir(orgSlug, slug), "groups")

  const groupFilePath = (orgSlug: string, slug: string, id: string) =>
    path.join(groupsDir(orgSlug, slug), `${id}.md`)

  const readGroupFile = Effect.fn("Markdown.readGroupFile")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeGroupId(id)
    return yield* readParsedFile(groupFilePath(orgSlug, slug, id))
  })

  const readGroupFileRaw = Effect.fn("Markdown.readGroupFileRaw")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeGroupId(id)
    const file = groupFilePath(orgSlug, slug, id)
    const content = yield* fs
      .readFileString(file, "utf8")
      .pipe(Effect.mapError(readFailed(file)))
    return {
      path: `orgs/${orgSlug}/projects/${slug}/groups/${id}.md`,
      content
    }
  })

  const createGroupFile = Effect.fn("Markdown.createGroupFile")(function* (
    orgSlug: string,
    slug: string,
    id: string,
    frontmatter: Record<string, unknown>,
    body: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeGroupId(id)
    const file = groupFilePath(orgSlug, slug, id)
    const dir = path.dirname(file)
    const content = markdownFileContent(frontmatter, body)
    yield* fs
      .makeDirectory(dir, { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) =>
            new MarkdownError({ cause, message: `create failed: ${file}` })
        )
      )
    yield* fs.writeFileString(file, content, { flag: "wx" }).pipe(
      Effect.mapError((cause) =>
        Match.value(cause.reason).pipe(
          Match.tag("AlreadyExists", () => new GroupIdTaken()),
          Match.orElse(
            () =>
              new MarkdownError({
                cause,
                message: `create failed: ${file}`
              })
          )
        )
      ),
      forgetting(file)
    )
  })

  const writeGroupFile = Effect.fn("Markdown.writeGroupFile")(function* (
    orgSlug: string,
    slug: string,
    id: string,
    frontmatter: Record<string, unknown>,
    body: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeGroupId(id)
    const file = groupFilePath(orgSlug, slug, id)
    const content = markdownFileContent(frontmatter, body)
    yield* fs.writeFileString(file, content).pipe(
      Effect.mapError(
        (cause) =>
          new MarkdownError({ cause, message: `write failed: ${file}` })
      ),
      forgetting(file)
    )
  })

  const writeGroupFileIfExists = Effect.fn("Markdown.writeGroupFileIfExists")(
    function* (
      orgSlug: string,
      slug: string,
      id: string,
      frontmatter: Record<string, unknown>,
      body: string
    ) {
      yield* ensureSafeOrgAndProject(orgSlug, slug)
      yield* ensureSafeGroupId(id)
      const file = groupFilePath(orgSlug, slug, id)
      const content = markdownFileContent(frontmatter, body)
      const exists = yield* fs
        .exists(file)
        .pipe(
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `write failed: ${file}` })
          )
        )
      if (!exists) return yield* new NotFound()
      yield* fs.writeFileString(file, content).pipe(
        Effect.mapError(
          (cause) =>
            new MarkdownError({ cause, message: `write failed: ${file}` })
        ),
        forgetting(file)
      )
    }
  )

  const removeGroupFile = Effect.fn("Markdown.removeGroupFile")(function* (
    orgSlug: string,
    slug: string,
    id: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* ensureSafeGroupId(id)
    const file = groupFilePath(orgSlug, slug, id)
    yield* fs.remove(file).pipe(
      Effect.mapError((cause) =>
        Match.value(cause.reason).pipe(
          Match.tag("NotFound", () => new NotFound()),
          Match.orElse(
            () =>
              new MarkdownError({
                cause,
                message: `remove failed: ${file}`
              })
          )
        )
      ),
      forgetting(file)
    )
  })

  const listGroupIds = Effect.fn("Markdown.listGroupIds")(function* (
    orgSlug: string,
    slug: string
  ) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const dir = groupsDir(orgSlug, slug)
    const entries = yield* fs.readDirectory(dir).pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed<ReadonlyArray<string>>([])
      ),
      Effect.mapError(
        (cause) =>
          new MarkdownError({
            cause,
            message: `list failed: ${dir}`
          })
      )
    )
    return entries
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .filter((id) => SAFE_GROUP_ID.test(id))
  })

  const isSafeLibraryKey = (key: string) =>
    SAFE_SLUG.test(key) && key.length <= LIBRARY_KEY_MAX_LENGTH

  const ensureSafeLibraryScope = (
    orgSlug: string,
    projectSlug: string | null
  ) =>
    projectSlug === null
      ? ensureSafeSlug(orgSlug)
      : ensureSafeOrgAndProject(orgSlug, projectSlug)

  const ensureSafeLibraryKey = (key: string) =>
    isSafeLibraryKey(key)
      ? Effect.void
      : Effect.fail(
          new MarkdownError({
            cause: undefined,
            message: `unsafe library key: ${key}`
          })
        )

  const libraryScopeDir = (
    orgSlug: string,
    projectSlug: string | null,
    folder: string
  ) =>
    projectSlug === null
      ? path.join(absoluteRoot, "orgs", orgSlug, folder)
      : path.join(projectDir(orgSlug, projectSlug), folder)

  const libraryDir = (
    orgSlug: string,
    projectSlug: string | null,
    kind: LibraryKind
  ) => libraryScopeDir(orgSlug, projectSlug, kind)

  const libraryFilePath = (
    orgSlug: string,
    projectSlug: string | null,
    kind: LibraryKind,
    key: string
  ) => path.join(libraryDir(orgSlug, projectSlug, kind), `${key}.md`)

  const readLibraryFile = (dir: string, key: string) => {
    const file = path.join(dir, `${key}.md`)
    return cachedRead(
      libraryFiles,
      file,
      fs
        .readFileString(file, "utf8")
        .pipe(Effect.map((content) => ({ key, content }) satisfies LibraryFile))
    ).pipe(
      Effect.map((entry) => [entry]),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
      Effect.mapError(
        (cause) => new MarkdownError({ cause, message: `read failed: ${file}` })
      )
    )
  }

  const listLibraryDir = (dir: string) =>
    Effect.gen(function* () {
      const entries = yield* fs.readDirectory(dir).pipe(
        Effect.catchReason("PlatformError", "NotFound", () =>
          Effect.succeed<ReadonlyArray<string>>([])
        ),
        Effect.mapError(
          (cause) =>
            new MarkdownError({ cause, message: `list failed: ${dir}` })
        )
      )
      const keys = entries
        .filter((entry) => entry.endsWith(".md"))
        .map((entry) => entry.slice(0, -3))
        .filter(isSafeLibraryKey)
        .toSorted()
      const files = yield* Effect.forEach(
        keys,
        (key) => readLibraryFile(dir, key),
        { concurrency: 8 }
      )
      return files.flat()
    })

  const listLibraryFiles = Effect.fn("Markdown.listLibraryFiles")(function* (
    orgSlug: string,
    projectSlug: string | null,
    kind: LibraryKind
  ) {
    yield* ensureSafeLibraryScope(orgSlug, projectSlug)
    return yield* listLibraryDir(libraryDir(orgSlug, projectSlug, kind))
  })

  const listLegacyTemplateFiles = Effect.fn("Markdown.listLegacyTemplateFiles")(
    function* (orgSlug: string, projectSlug: string | null) {
      yield* ensureSafeLibraryScope(orgSlug, projectSlug)
      return yield* listLibraryDir(
        libraryScopeDir(orgSlug, projectSlug, LEGACY_TEMPLATES_FOLDER)
      )
    }
  )

  const removeLegacyTemplatesDir = Effect.fn(
    "Markdown.removeLegacyTemplatesDir"
  )(function* (orgSlug: string, projectSlug: string | null) {
    yield* ensureSafeLibraryScope(orgSlug, projectSlug)
    const dir = libraryScopeDir(orgSlug, projectSlug, LEGACY_TEMPLATES_FOLDER)
    return yield* fs.remove(dir, { recursive: true }).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed(false)
      ),
      Effect.mapError(
        (cause) =>
          new MarkdownError({ cause, message: `remove failed: ${dir}` })
      ),
      forgetting(dir)
    )
  })

  const listDirs = (dir: string, names: RegExp) =>
    fs.readDirectory(dir).pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed<ReadonlyArray<string>>([])
      ),
      Effect.mapError(
        (cause) => new MarkdownError({ cause, message: `list failed: ${dir}` })
      ),
      Effect.map((entries) =>
        entries.filter((entry) => names.test(entry)).toSorted()
      )
    )

  const listSlugDirs = (dir: string) => listDirs(dir, SAFE_SLUG)

  const listPersonalDocOwners = Effect.fn("Markdown.listPersonalDocOwners")(
    function* (orgSlug: string) {
      yield* ensureSafeSlug(orgSlug)
      return yield* listDirs(personalDir(orgSlug), SAFE_USER_ID)
    }
  )

  const listOrgSlugs = Effect.fn("Markdown.listOrgSlugs")(function* () {
    return yield* listSlugDirs(path.join(absoluteRoot, "orgs"))
  })

  const listProjectSlugs = Effect.fn("Markdown.listProjectSlugs")(function* (
    orgSlug: string
  ) {
    yield* ensureSafeSlug(orgSlug)
    return yield* listSlugDirs(
      path.join(absoluteRoot, "orgs", orgSlug, "projects")
    )
  })

  const writeLibraryFile = Effect.fn("Markdown.writeLibraryFile")(function* (
    orgSlug: string,
    projectSlug: string | null,
    kind: LibraryKind,
    key: string,
    content: string
  ) {
    yield* ensureSafeLibraryScope(orgSlug, projectSlug)
    yield* ensureSafeLibraryKey(key)
    const file = libraryFilePath(orgSlug, projectSlug, kind, key)
    const failed = (cause: unknown) =>
      new MarkdownError({ cause, message: `write failed: ${file}` })
    yield* fs
      .makeDirectory(path.dirname(file), { recursive: true })
      .pipe(Effect.mapError(failed))
    const temporary = yield* ticketTemporaryFile(file)
    yield* Effect.gen(function* () {
      yield* fs
        .writeFileString(temporary, content, { flag: "wx" })
        .pipe(Effect.mapError(failed))
      yield* fs.rename(temporary, file).pipe(Effect.mapError(failed))
    }).pipe(
      Effect.ensuring(
        fs.remove(temporary, { force: true }).pipe(Effect.ignore)
      ),
      forgetting(file)
    )
  })

  const orgLibraryFilePath = (orgSlug: string) =>
    path.join(absoluteRoot, "orgs", orgSlug, "library.md")

  const readOrgLibraryFile = Effect.fn("Markdown.readOrgLibraryFile")(
    function* (orgSlug: string) {
      yield* ensureSafeSlug(orgSlug)
      const file = orgLibraryFilePath(orgSlug)
      return yield* fs.readFileString(file, "utf8").pipe(
        Effect.catchReason("PlatformError", "NotFound", () =>
          Effect.succeed(null)
        ),
        Effect.mapError(
          (cause) =>
            new MarkdownError({
              cause,
              message: `read failed: ${file}`
            })
        )
      )
    }
  )

  const writeOrgLibraryFile = Effect.fn("Markdown.writeOrgLibraryFile")(
    function* (orgSlug: string, content: string) {
      yield* ensureSafeSlug(orgSlug)
      const file = orgLibraryFilePath(orgSlug)
      const failed = (cause: unknown) =>
        new MarkdownError({ cause, message: `write failed: ${file}` })
      yield* fs
        .makeDirectory(path.dirname(file), { recursive: true })
        .pipe(Effect.mapError(failed))
      const temporary = yield* ticketTemporaryFile(file)
      yield* Effect.gen(function* () {
        yield* fs
          .writeFileString(temporary, content, { flag: "wx" })
          .pipe(Effect.mapError(failed))
        yield* fs.rename(temporary, file).pipe(Effect.mapError(failed))
      }).pipe(
        Effect.ensuring(
          fs.remove(temporary, { force: true }).pipe(Effect.ignore)
        )
      )
    }
  )

  const removeOrgLibraryFile = Effect.fn("Markdown.removeOrgLibraryFile")(
    function* (orgSlug: string) {
      yield* ensureSafeSlug(orgSlug)
      const file = orgLibraryFilePath(orgSlug)
      yield* fs
        .remove(file, { force: true })
        .pipe(
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `remove failed: ${file}` })
          )
        )
    }
  )

  const removeLibraryFile = Effect.fn("Markdown.removeLibraryFile")(function* (
    orgSlug: string,
    projectSlug: string | null,
    kind: LibraryKind,
    key: string
  ) {
    yield* ensureSafeLibraryScope(orgSlug, projectSlug)
    yield* ensureSafeLibraryKey(key)
    const file = libraryFilePath(orgSlug, projectSlug, kind, key)
    return yield* fs.remove(file).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed(false)
      ),
      Effect.mapError(
        (cause) =>
          new MarkdownError({
            cause,
            message: `remove failed: ${file}`
          })
      ),
      forgetting(file)
    )
  })

  const isContentHash = Schema.is(ContentHash)

  const historyFilePath = (orgSlug: string, slug: string, hash: string) =>
    path.join(projectDir(orgSlug, slug), "history", `${hash}.md`)

  const writeSnapshot = Effect.fnUntraced(function* (
    file: string,
    content: string
  ) {
    const failed = (cause: unknown) =>
      new MarkdownError({ cause, message: `write failed: ${file}` })
    const existing = yield* fs.readFileString(file, "utf8").pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed(null)
      ),
      Effect.mapError(failed)
    )
    if (existing === content) return
    yield* fs
      .makeDirectory(path.dirname(file), { recursive: true })
      .pipe(Effect.mapError(failed))
    const temporary = yield* ticketTemporaryFile(file)
    yield* fs
      .writeFileString(temporary, content, { flag: "wx" })
      .pipe(
        Effect.andThen(
          existing === null
            ? fs
                .link(temporary, file)
                .pipe(
                  Effect.catchReason(
                    "PlatformError",
                    "AlreadyExists",
                    () => Effect.void
                  )
                )
            : fs.rename(temporary, file)
        ),
        Effect.mapError(failed),
        Effect.ensuring(
          fs.remove(temporary, { force: true }).pipe(Effect.ignore)
        )
      )
  })

  const saveDescriptionSnapshot = Effect.fn("Markdown.saveDescriptionSnapshot")(
    function* (orgSlug: string, slug: string, body: string) {
      yield* ensureSafeOrgAndProject(orgSlug, slug)
      const content = descriptionContent(body)
      const hash = ContentHash.make(contentHash(content))
      if (Buffer.byteLength(content, "utf8") <= MAX_DESCRIPTION_SNAPSHOT_BYTES)
        yield* writeSnapshot(historyFilePath(orgSlug, slug, hash), content)
      return hash
    }
  )

  const readDescriptionSnapshot = Effect.fn("Markdown.readDescriptionSnapshot")(
    function* (orgSlug: string, slug: string, hash: string) {
      yield* ensureSafeOrgAndProject(orgSlug, slug)
      if (!isContentHash(hash))
        return yield* new MarkdownError({
          cause: undefined,
          message: `unsafe description hash: ${hash}`
        })
      const file = historyFilePath(orgSlug, slug, hash)
      return yield* fs
        .readFileString(file, "utf8")
        .pipe(Effect.mapError(readFailed(file)))
    }
  )

  const existingDescriptionSnapshots = Effect.fn(
    "Markdown.existingDescriptionSnapshots"
  )(function* (orgSlug: string, slug: string, hashes: ReadonlyArray<string>) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    const found = yield* Effect.forEach(
      new Set(hashes.filter(isContentHash)),
      (hash) => {
        const file = historyFilePath(orgSlug, slug, hash)
        return fs.exists(file).pipe(
          Effect.map((exists) => (exists ? [hash] : [])),
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `read failed: ${file}` })
          )
        )
      },
      { concurrency: 16 }
    )
    return new Set<string>(found.flat())
  })

  const copyDescriptionSnapshots = Effect.fn(
    "Markdown.copyDescriptionSnapshots"
  )(function* (
    fromOrgSlug: string,
    fromSlug: string,
    toOrgSlug: string,
    toSlug: string,
    hashes: ReadonlyArray<string>,
    rewrite?: (body: string) => string
  ) {
    yield* ensureSafeOrgAndProject(fromOrgSlug, fromSlug)
    yield* ensureSafeOrgAndProject(toOrgSlug, toSlug)
    const mapped = new Map<string, ContentHash>()
    yield* Effect.forEach(
      new Set(hashes.filter(isContentHash)),
      (hash) => {
        const source = historyFilePath(fromOrgSlug, fromSlug, hash)
        return fs.readFileString(source, "utf8").pipe(
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.succeed(null)
          ),
          Effect.mapError(
            (cause) =>
              new MarkdownError({ cause, message: `read failed: ${source}` })
          ),
          Effect.flatMap((content) => {
            if (content === null) return Effect.void
            const nextContent =
              rewrite === undefined
                ? content
                : descriptionContent(rewrite(content))
            const nextHash = ContentHash.make(
              rewrite === undefined ? hash : contentHash(nextContent)
            )
            return writeSnapshot(
              historyFilePath(toOrgSlug, toSlug, nextHash),
              nextContent
            ).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  mapped.set(hash, nextHash)
                })
              )
            )
          })
        )
      },
      { concurrency: 16, discard: true }
    )
    return mapped satisfies ReadonlyMap<string, ContentHash>
  })

  const removeDescriptionSnapshots = Effect.fn(
    "Markdown.removeDescriptionSnapshots"
  )(function* (orgSlug: string, slug: string, hashes: ReadonlyArray<string>) {
    yield* ensureSafeOrgAndProject(orgSlug, slug)
    yield* Effect.forEach(
      new Set(hashes.filter(isContentHash)),
      (hash) => {
        const file = historyFilePath(orgSlug, slug, hash)
        return fs.remove(file, { force: true }).pipe(
          Effect.mapError(
            (cause) =>
              new MarkdownError({
                cause,
                message: `failed to remove ${file}`
              })
          )
        )
      },
      { concurrency: 16, discard: true }
    )
  })

  return Markdown.of({
    projectDir,
    docsDir,
    listPersonalDocOwners,
    readProjectFile,
    readProjectFileRaw,
    writeProjectFile,
    removeProjectDir,
    readTicketFile,
    readTicketParts,
    readTicketFileRaw,
    createTicketFile,
    writeTicketFile,
    writeTicketFileRaw,
    writeTicketWithRegion,
    removeTicketFile,
    listTicketIds,
    scanTicketFiles,
    readGroupFile,
    readGroupFileRaw,
    createGroupFile,
    writeGroupFile,
    writeGroupFileIfExists,
    removeGroupFile,
    listGroupIds,
    libraryDir,
    listLibraryFiles,
    writeLibraryFile,
    readOrgLibraryFile,
    writeOrgLibraryFile,
    removeOrgLibraryFile,
    removeLibraryFile,
    listOrgSlugs,
    listProjectSlugs,
    listLegacyTemplateFiles,
    removeLegacyTemplatesDir,
    saveDescriptionSnapshot,
    readDescriptionSnapshot,
    existingDescriptionSnapshots,
    copyDescriptionSnapshots,
    removeDescriptionSnapshots,
    root: absoluteRoot
  })
})

export const layer = Layer.effect(Markdown, make)
