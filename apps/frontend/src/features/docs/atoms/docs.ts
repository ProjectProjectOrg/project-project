import type {
  CreateDocInput,
  Doc,
  DocId,
  DocSummary,
  DocTextHit,
  DocTree,
  MoveDocInput,
  PinDocInput,
  RenameDocInput
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { Api } from "@/api/Api"
import { Keys, projectScope } from "@/api/keys"
import { preloadQuery, query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"
import { withDoc, withoutDoc } from "@/features/docs/lib/docTree"

export type DocsRequest = ReturnType<typeof docsRequest>

export const docsRequest = (orgSlug: string, slug: string) =>
  ({ _view: "docs", params: { orgSlug, slug } }) as const

const docsScope = (req: Readonly<{ params: DocsRequest["params"] }>) =>
  projectScope(req.params.orgSlug, req.params.slug)

const docsQuery = (req: DocsRequest) =>
  query("docs", "list", {
    params: req.params,
    reactivityKeys: [Keys.docs(docsScope(req))]
  })

export const docsFor = Atom.family((req: DocsRequest) =>
  Atom.optimistic(docsQuery(req))
)

export const docTextSearch = Atom.family(
  (req: Readonly<{ params: DocsRequest["params"]; q: string }>) =>
    query("docs", "textSearch", {
      params: req.params,
      query: { q: req.q },
      reactivityKeys: [Keys.docs(docsScope(req))],
      timeToLive: 0
    })
)

export const idleDocTextSearch: ReturnType<typeof docTextSearch> = Atom.make(
  AsyncResult.success<ReadonlyArray<DocTextHit>>([])
)

export const idleDocs = Atom.make(AsyncResult.success<DocTree>({ docs: [] }))

export type DocRequest = ReturnType<typeof docRequest>

export const docRequest = (orgSlug: string, slug: string, id: DocId) =>
  ({ _view: "doc", params: { orgSlug, slug, id } }) as const

const docQuery = (req: DocRequest) =>
  query("docs", "get", {
    params: req.params,
    reactivityKeys: [Keys.doc(docsScope(req), req.params.id)]
  })

// The doc's room as it is right now, for the editor to start from. A new
// atom on every call, so it's never served from a cache or a saved
// snapshot: starting from an old state would let someone type into text
// that's already gone.
export const roomSnapshot = (orgSlug: string, slug: string, id: DocId) =>
  Api.runtime.atom(
    Effect.gen(function* () {
      const client = yield* Api
      return yield* client.docs.roomSnapshot({
        params: { orgSlug, slug, id }
      })
    })
  )

export const docFor = Atom.family((req: DocRequest) =>
  Atom.optimistic(docQuery(req))
)

// A doc being created opens from what the client already knows, instead of
// asking the server for a doc it doesn't have yet.
export const seedDoc = (
  registry: AtomRegistry.AtomRegistry,
  req: DocRequest,
  doc: Doc
) => preloadQuery(registry, docQuery(req), doc, { fresh: true })

// What went wrong with the last change to a project's docs, shown in its
// docs sidebar.
export const docsNotice = Atom.family((_req: DocsRequest) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive)
)

const summaryOf = ({ id, parentId, title, updatedAt, pinned }: DocSummary) =>
  ({ id, parentId, title, updatedAt, pinned }) satisfies DocSummary

type DocKey = Readonly<{ req: DocsRequest; id: DocId }>

export const createDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "createDoc",
    predict: (tree, input: Omit<CreateDocInput, "id">) =>
      withDoc(tree, {
        id,
        parentId: input.parentId,
        title: input.title,
        updatedAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
        pinned: false
      }),
    call: (client, input) =>
      client.docs.create({ params: req.params, payload: { ...input, id } }),
    confirm: (tree, created) => withDoc(tree, summaryOf(created))
  })
)

const docAndPins = (req: DocsRequest, id: DocId) => [
  Keys.doc(docsScope(req), id),
  Keys.pins(req.params.orgSlug)
]

const placed = (tree: DocTree, id: DocId) =>
  tree.docs.find((doc) => doc.id === id)

export const renameDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "renameDoc",
    predict: (tree, input: RenameDocInput) => {
      const doc = placed(tree, id)
      return doc === undefined
        ? tree
        : withDoc(tree, { ...doc, title: input.title })
    },
    call: (client, payload) =>
      client.docs.rename({ params: { ...req.params, id }, payload }),
    confirm: (tree, renamed) => withDoc(tree, summaryOf(renamed)),
    publish: () => docAndPins(req, id)
  })
)

export const moveDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "moveDoc",
    predict: (tree, input: MoveDocInput) => {
      const doc = placed(tree, id)
      return doc === undefined
        ? tree
        : withDoc(tree, { ...doc, parentId: input.parentId })
    },
    call: (client, payload) =>
      client.docs.move({ params: { ...req.params, id }, payload }),
    confirm: (tree, moved) => withDoc(tree, summaryOf(moved)),
    publish: () => docAndPins(req, id)
  })
)

export const pinDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "pinDoc",
    predict: (tree, input: PinDocInput) => {
      const doc = placed(tree, id)
      return doc === undefined
        ? tree
        : withDoc(tree, { ...doc, pinned: input.pinned })
    },
    call: (client, payload) =>
      client.docs.pin({ params: { ...req.params, id }, payload }),
    confirm: (tree, pinned) => withDoc(tree, summaryOf(pinned)),
    publish: () => [Keys.doc(docsScope(req), id)]
  })
)

export type DeleteDocCommand = Readonly<{
  subpages: ReadonlyArray<DocId>
}>

export const deleteDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "deleteDoc",
    predict: (tree, _input: DeleteDocCommand) => withoutDoc(tree, id),
    call: (client) => client.docs.delete({ params: { ...req.params, id } }),
    confirm: (tree) => withoutDoc(tree, id),
    publish: (_deleted, { subpages }) => [
      ...docAndPins(req, id),
      ...subpages.map((subpage) => Keys.doc(docsScope(req), subpage))
    ]
  })
)
