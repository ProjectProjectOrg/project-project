import type {
  CreateDocInput,
  DocFolderInput,
  DocId,
  DocPath,
  MoveDocFolderInput,
  MoveDocInput,
  UpdateDocInput
} from "@pp/shared"
import * as Atom from "effect/reactivity/Atom"

import { Keys, projectScope } from "@/api/keys"
import { query } from "@/api/query"
import { replaceWith, viewMutation } from "@/api/viewMutation"
import {
  withDoc,
  withFolder,
  withFolderMoved,
  withoutDoc,
  withoutFolder
} from "@/features/docs/lib/docTree"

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

export type DocRequest = ReturnType<typeof docRequest>

export const docRequest = (orgSlug: string, slug: string, id: DocId) =>
  ({ _view: "doc", params: { orgSlug, slug, id } }) as const

const docQuery = (req: DocRequest) =>
  query("docs", "get", {
    params: req.params,
    reactivityKeys: [Keys.doc(docsScope(req), req.params.id)]
  })

export const docFor = Atom.family((req: DocRequest) =>
  Atom.optimistic(docQuery(req))
)

export const updateDoc = Atom.family((req: DocRequest) =>
  viewMutation(docFor(req), {
    name: "updateDoc",
    predict: (doc, input: UpdateDocInput) => ({
      ...doc,
      content: input.content
    }),
    call: (client, payload) =>
      client.docs.update({ params: req.params, payload }),
    confirm: replaceWith
  })
)

export type CreateDocCommand = Readonly<{
  payload: CreateDocInput
  prediction: Readonly<{ id: DocId }>
}>

export const createDoc = Atom.family((req: DocsRequest) =>
  viewMutation(docsFor(req), {
    name: "createDoc",
    predict: (tree, input: CreateDocCommand) =>
      withDoc(tree, { id: input.prediction.id, path: input.payload.path }),
    call: (client, input) =>
      client.docs.create({ params: req.params, payload: input.payload }),
    confirm: (tree, created, input) =>
      withDoc(withoutDoc(tree, input.prediction.id), {
        id: created.id,
        path: created.path
      })
  })
)

type DocKey = Readonly<{ req: DocsRequest; id: DocId }>

export const moveDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "moveDoc",
    predict: (tree, input: MoveDocInput) =>
      withDoc(tree, { id, path: input.path }),
    call: (client, payload) =>
      client.docs.move({ params: { ...req.params, id }, payload }),
    confirm: (tree, moved) => withDoc(tree, { id, path: moved.path }),
    publish: () => [Keys.doc(docsScope(req), id)]
  })
)

export const deleteDoc = Atom.family(({ req, id }: DocKey) =>
  viewMutation(docsFor(req), {
    name: "deleteDoc",
    predict: (tree, _input: void) => withoutDoc(tree, id),
    call: (client) => client.docs.delete({ params: { ...req.params, id } }),
    confirm: (tree) => withoutDoc(tree, id),
    publish: () => [Keys.doc(docsScope(req), id)]
  })
)

export const createDocFolder = Atom.family((req: DocsRequest) =>
  viewMutation(docsFor(req), {
    name: "createDocFolder",
    predict: (tree, input: DocFolderInput) => withFolder(tree, input.path),
    call: (client, payload) =>
      client.docs.createFolder({ params: req.params, payload }),
    confirm: (tree, _created, input) => withFolder(tree, input.path)
  })
)

type FolderKey = Readonly<{ req: DocsRequest; path: DocPath }>

export const moveDocFolder = Atom.family(({ req }: FolderKey) =>
  viewMutation(docsFor(req), {
    name: "moveDocFolder",
    predict: (tree, input: MoveDocFolderInput) =>
      withFolderMoved(tree, input.from, input.to),
    call: (client, payload) =>
      client.docs.moveFolder({ params: req.params, payload }),
    confirm: (tree, _moved, input) =>
      withFolderMoved(tree, input.from, input.to)
  })
)

export const deleteDocFolder = Atom.family(({ req, path }: FolderKey) =>
  viewMutation(docsFor(req), {
    name: "deleteDocFolder",
    predict: (tree, _input: void) => withoutFolder(tree, path),
    call: (client) =>
      client.docs.deleteFolder({ params: req.params, query: { path } }),
    confirm: (tree) => withoutFolder(tree, path)
  })
)
