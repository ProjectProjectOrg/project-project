import { Db } from "@pp/db"
import {
  BlockIcon,
  type CreateViewInput,
  FALLBACK_BLOCK_ICON,
  LibraryColor,
  LibraryDescription,
  LibraryName,
  normalizeLineEndings,
  NotFound,
  ProjectScope,
  type ReorderViewInput,
  type SharedView,
  slugify,
  type UpdateViewInput,
  VIEW_KEY_MAX_LENGTH,
  ViewKey,
  ViewOrderKey,
  ViewSettings
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { generateKeyBetween } from "fractional-indexing"

import * as KeyedLock from "../locks/KeyedLock"
import { markdownFileContent, parseMarkdownFile } from "../markdown/fileContent"
import * as Markdown from "../markdown/Markdown"
import { notifyProjectChange } from "../projects/projectChange"

export class Views extends Context.Service<
  Views,
  Readonly<{
    list: () => Effect.Effect<
      ReadonlyArray<SharedView>,
      Markdown.MarkdownError,
      ProjectScope
    >
    create: (
      input: CreateViewInput
    ) => Effect.Effect<SharedView, Markdown.MarkdownError, ProjectScope>
    update: (
      key: ViewKey,
      input: UpdateViewInput
    ) => Effect.Effect<
      SharedView,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    reorder: (
      key: ViewKey,
      input: ReorderViewInput
    ) => Effect.Effect<
      SharedView,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    remove: (
      key: ViewKey
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError, ProjectScope>
  }>
>()("@pp/server-core/views/Views") {}

const withDefault = <S extends Schema.Top>(schema: S, value: S["Type"]) =>
  schema.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(value)))

const ViewFrontmatter = Schema.Struct({
  name: LibraryName,
  icon: withDefault(BlockIcon, FALLBACK_BLOCK_ICON),
  color: withDefault(LibraryColor, null),
  order: ViewOrderKey
})

const decodeFrontmatter = Schema.decodeUnknownOption(ViewFrontmatter)
const decodeSettings = Schema.decodeUnknownOption(ViewSettings)
const decodeKey = Schema.decodeUnknownOption(ViewKey)
const decodeDescription = Schema.decodeUnknownOption(LibraryDescription)
const encodeFrontmatter = Schema.encodeSync(ViewFrontmatter)
const encodeSettings = Schema.encodeSync(ViewSettings)
const makeKey = Schema.decodeSync(ViewKey)
const makeOrderKey = Schema.decodeSync(ViewOrderKey)

const defined = <A extends object>(record: A) =>
  Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined)
  )

const viewFileContent = (view: SharedView) => {
  const settings = encodeSettings(view.settings)
  return markdownFileContent(
    {
      ...encodeFrontmatter({
        name: view.name,
        icon: view.icon,
        color: view.color,
        order: view.orderKey
      }),
      ...defined(settings),
      filter: defined(settings.filter)
    },
    view.description
  )
}

const parseViewFile = (file: Markdown.LibraryFile) => {
  try {
    const parsed = parseMarkdownFile(normalizeLineEndings(file.content))
    return Option.all({
      key: decodeKey(file.key),
      frontmatter: decodeFrontmatter(parsed.data),
      settings: decodeSettings(parsed.data),
      description: decodeDescription(parsed.content.trim())
    }).pipe(
      Option.map(
        ({ key, frontmatter, settings, description }) =>
          ({
            key,
            orderKey: frontmatter.order,
            name: frontmatter.name,
            icon: frontmatter.icon,
            color: frontmatter.color,
            description,
            settings
          }) satisfies SharedView
      )
    )
  } catch {
    return Option.none()
  }
}

const byOrder = (a: SharedView, b: SharedView) =>
  a.orderKey === b.orderKey
    ? a.key.localeCompare(b.key)
    : a.orderKey < b.orderKey
      ? -1
      : 1

const freeViewKey = (name: string, taken: ReadonlySet<string>) => {
  const base = slugify(name) || "view"
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`
    const stem = base
      .slice(0, VIEW_KEY_MAX_LENGTH - suffix.length)
      .replace(/-+$/u, "")
    const key = `${stem}${suffix}`
    if (!taken.has(key)) return makeKey(key)
  }
}

const make = Effect.gen(function* () {
  const db = yield* Db
  const markdown = yield* Markdown.Markdown
  const keyedLock = yield* KeyedLock.KeyedLock

  const files = Effect.flatMap(ProjectScope, ({ orgSlug, slug }) =>
    markdown.listLibraryFiles(orgSlug, slug, "views")
  )

  const readAll = Effect.gen(function* () {
    const listed = yield* files
    const views = listed.flatMap((file) => {
      const view = parseViewFile(file)
      return Option.isSome(view) ? [view.value] : []
    })
    if (views.length < listed.length) {
      yield* Effect.logWarning("skipping unreadable view files").pipe(
        Effect.annotateLogs({
          keys: listed
            .map((file) => file.key)
            .filter((key) => !views.some((view) => view.key === key))
        })
      )
    }
    return { keys: listed.map((file) => file.key), views }
  })

  const withViewLock = <A, E>(effect: Effect.Effect<A, E, ProjectScope>) =>
    Effect.flatMap(ProjectScope, ({ orgSlug, slug }) =>
      keyedLock.withLock(KeyedLock.LockKey.viewFiles(orgSlug, slug), effect)
    )

  const save = (view: SharedView) =>
    Effect.gen(function* () {
      const { orgSlug, slug, projectId } = yield* ProjectScope
      yield* markdown.writeLibraryFile(
        orgSlug,
        slug,
        "views",
        view.key,
        viewFileContent(view)
      )
      yield* notify(projectId)
      return view
    })

  const notify = (projectId: string) =>
    db
      .execute(notifyProjectChange(projectId, { kind: "views", id: null }))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("project change notification failed", cause)
        ),
        Effect.asVoid
      )

  const existing = (key: ViewKey) =>
    Effect.flatMap(readAll, ({ views }) => {
      const view = views.find((entry) => entry.key === key)
      return view === undefined
        ? Effect.fail(new NotFound())
        : Effect.succeed(view)
    })

  const list = Effect.fn("Views.list")(function* () {
    const { views } = yield* readAll
    return views.toSorted(byOrder)
  })

  const create = Effect.fn("Views.create")(function* (input: CreateViewInput) {
    return yield* withViewLock(
      Effect.gen(function* () {
        const { keys, views } = yield* readAll
        const last = views.toSorted(byOrder).at(-1)
        return yield* save({
          ...input,
          key: freeViewKey(input.name, new Set(keys)),
          orderKey: makeOrderKey(
            generateKeyBetween(last?.orderKey ?? null, null)
          )
        })
      })
    )
  })

  const update = Effect.fn("Views.update")(function* (
    key: ViewKey,
    input: UpdateViewInput
  ) {
    return yield* withViewLock(
      Effect.gen(function* () {
        const view = yield* existing(key)
        return yield* save({
          ...view,
          name: input.name ?? view.name,
          icon: input.icon ?? view.icon,
          color: input.color === undefined ? view.color : input.color,
          description: input.description ?? view.description,
          settings: input.settings ?? view.settings
        })
      })
    )
  })

  const reorder = Effect.fn("Views.reorder")(function* (
    key: ViewKey,
    input: ReorderViewInput
  ) {
    return yield* withViewLock(
      Effect.flatMap(existing(key), (view) =>
        save({ ...view, orderKey: input.orderKey })
      )
    )
  })

  const remove = Effect.fn("Views.remove")(function* (key: ViewKey) {
    const { orgSlug, slug, projectId } = yield* ProjectScope
    const removed = yield* withViewLock(
      markdown.removeLibraryFile(orgSlug, slug, "views", key)
    )
    if (!removed) return yield* new NotFound()
    return yield* notify(projectId)
  })

  return Views.of({ list, create, update, reorder, remove })
})

export const layer = Layer.effect(Views, make)
