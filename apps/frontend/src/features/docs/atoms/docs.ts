import type {
  CreateOrgDocInput,
  Doc,
  DocId,
  DocSummary,
  DocTextHit,
  DocTree,
  MoveOrgDocInput,
  OrgDocsSearchQuery,
  PinDocInput,
  RenameDocInput
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import type * as AtomRegistry from "effect/reactivity/AtomRegistry"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { preloadQuery, query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"
import { spaceOfInput } from "@/features/docs/lib/docSpaces"
import { withDoc, withDocMoved, withoutDoc } from "@/features/docs/lib/docTree"

export type DocSpacesRequest = ReturnType<typeof docSpacesRequest>

export const docSpacesRequest = (orgSlug: string) =>
  ({ _view: "docSpaces", params: { orgSlug } }) as const

const docSpacesQuery = (req: DocSpacesRequest) =>
  query("docs", "spaces", {
    params: req.params,
    reactivityKeys: [
      Keys.docSpaces(req.params.orgSlug),
      Keys.projects(req.params.orgSlug)
    ]
  })

export const docSpacesFor = Atom.family((req: DocSpacesRequest) =>
  Atom.optimistic(docSpacesQuery(req))
)

export type OrgDocsRequest = ReturnType<typeof orgDocsRequest>

export const orgDocsRequest = (orgSlug: string) =>
  ({ _view: "orgDocs", params: { orgSlug } }) as const

const orgDocsQuery = (req: OrgDocsRequest) =>
  query("docs", "orgList", {
    params: req.params,
    query: {},
    reactivityKeys: [
      Keys.orgDocs(req.params.orgSlug),
      Keys.projects(req.params.orgSlug)
    ]
  })

export const orgDocsFor = Atom.family((req: OrgDocsRequest) =>
  Atom.optimistic(orgDocsQuery(req))
)

export const idleDocs = Atom.make(AsyncResult.success<DocTree>({ docs: [] }))

export const orgDocTextSearch = Atom.family(
  (
    req: Readonly<{
      params: OrgDocsRequest["params"]
      query: OrgDocsSearchQuery
    }>
  ) =>
    query("docs", "orgTextSearch", {
      params: req.params,
      query: req.query,
      reactivityKeys: [Keys.orgDocs(req.params.orgSlug)],
      timeToLive: 0
    })
)

export const idleDocTextSearch: ReturnType<typeof orgDocTextSearch> = Atom.make(
  AsyncResult.success<ReadonlyArray<DocTextHit>>([])
)

export type OrgDocRequest = ReturnType<typeof orgDocRequest>

export const orgDocRequest = (orgSlug: string, id: DocId) =>
  ({ _view: "orgDoc", params: { orgSlug, id } }) as const

const orgDocQuery = (req: OrgDocRequest) =>
  query("docs", "orgGet", {
    params: req.params,
    reactivityKeys: [Keys.orgDoc(req.params.orgSlug, req.params.id)]
  })

export const orgDocFor = Atom.family((req: OrgDocRequest) =>
  Atom.optimistic(orgDocQuery(req))
)

// The doc's room as it is right now, for the editor to start from. A new
// atom on every call, so it's never served from a cache or a saved
// snapshot: starting from an old state would let someone type into text
// that's already gone.
export const orgRoomSnapshot = (orgSlug: string, id: DocId) =>
  Api.runtime.atom(
    Effect.gen(function* () {
      const client = yield* Api
      return yield* client.docs.orgRoomSnapshot({ params: { orgSlug, id } })
    })
  )

// A doc being created opens from what the client already knows, instead of
// asking the server for a doc it doesn't have yet.
export const seedDoc = (
  registry: AtomRegistry.AtomRegistry,
  req: OrgDocRequest,
  doc: Doc
) => preloadQuery(registry, orgDocQuery(req), doc, { fresh: true })

// What went wrong with the last change to the docs, shown on the docs pages.
export const docsNotice = Atom.family((_req: OrgDocsRequest) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive)
)

const summaryOf = ({
  id,
  parentId,
  title,
  updatedAt,
  pinned,
  space,
  canWrite
}: DocSummary) =>
  ({
    id,
    parentId,
    title,
    updatedAt,
    pinned,
    space,
    canWrite
  }) satisfies DocSummary

type DocKey = Readonly<{ req: OrgDocsRequest; id: DocId }>

const docAndPins = (req: OrgDocsRequest, id: DocId) => [
  Keys.orgDoc(req.params.orgSlug, id),
  Keys.pins(req.params.orgSlug)
]

const placed = (tree: DocTree, id: DocId) =>
  tree.docs.find((doc) => doc.id === id)

export const createOrgDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(orgDocsFor(req), {
    name: "createOrgDoc",
    predict: (tree, input: CreateOrgDocInput) =>
      withDoc(tree, {
        id,
        parentId: input.parentId,
        title: input.title,
        updatedAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
        pinned: false,
        space: spaceOfInput(input),
        canWrite: true
      }),
    call: (client, input) =>
      client.docs.orgCreate({ params: req.params, payload: { ...input, id } }),
    confirm: (tree, created) => withDoc(tree, summaryOf(created)),
    publish: () => [Keys.docSpaces(req.params.orgSlug)]
  })
)

export const renameOrgDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(orgDocsFor(req), {
    name: "renameOrgDoc",
    predict: (tree, input: RenameDocInput) => {
      const doc = placed(tree, id)
      return doc === undefined
        ? tree
        : withDoc(tree, { ...doc, title: input.title })
    },
    call: (client, payload) =>
      client.docs.orgRename({ params: { ...req.params, id }, payload }),
    confirm: (tree, renamed) => withDoc(tree, summaryOf(renamed)),
    publish: () => docAndPins(req, id)
  })
)

export type MoveDocCommand = Readonly<{
  to: MoveOrgDocInput
  subpages: ReadonlyArray<DocId>
}>

export const moveOrgDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(orgDocsFor(req), {
    name: "moveOrgDoc",
    predict: (tree, { to }: MoveDocCommand) => withDocMoved(tree, id, to),
    call: (client, { to }) =>
      client.docs.orgMove({ params: { ...req.params, id }, payload: to }),
    confirm: (tree, moved, { to }) =>
      withDoc(withDocMoved(tree, id, to), summaryOf(moved)),
    publish: (_moved, { to, subpages }) =>
      to.targetSpace === undefined
        ? docAndPins(req, id)
        : [
            ...docAndPins(req, id),
            Keys.docSpaces(req.params.orgSlug),
            ...subpages.map((subpage) =>
              Keys.orgDoc(req.params.orgSlug, subpage)
            )
          ]
  })
)

export const pinOrgDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(orgDocsFor(req), {
    name: "pinOrgDoc",
    predict: (tree, input: PinDocInput) => {
      const doc = placed(tree, id)
      return doc === undefined
        ? tree
        : withDoc(tree, { ...doc, pinned: input.pinned })
    },
    call: (client, payload) =>
      client.docs.orgPin({ params: { ...req.params, id }, payload }),
    confirm: (tree, pinned) => withDoc(tree, summaryOf(pinned)),
    publish: () => [Keys.orgDoc(req.params.orgSlug, id)]
  })
)

export type DeleteDocCommand = Readonly<{
  subpages: ReadonlyArray<DocId>
}>

export const deleteOrgDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(orgDocsFor(req), {
    name: "deleteOrgDoc",
    predict: (tree, _input: DeleteDocCommand) => withoutDoc(tree, id),
    call: (client) => client.docs.orgDelete({ params: { ...req.params, id } }),
    confirm: (tree) => withoutDoc(tree, id),
    publish: (_deleted, { subpages }) => [
      ...docAndPins(req, id),
      Keys.docSpaces(req.params.orgSlug),
      ...subpages.map((subpage) => Keys.orgDoc(req.params.orgSlug, subpage))
    ]
  })
)
