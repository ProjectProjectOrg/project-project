import { Doc, DocId, DocSpaceSummary, DocTree } from "@pp/shared"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Reactivity from "effect/reactivity/Reactivity"
import * as Schema from "effect/Schema"
import { expect, it, vi } from "vitest"

import { Api } from "@/api/Api"
import { Keys } from "@/api/keys"
import { stubFetch } from "@/api/testFetch"
import { projectDocCount } from "@/features/docs/lib/docSpaces"

import {
  deleteOrgDoc,
  docSpacesFor,
  docSpacesRequest,
  moveOrgDoc,
  orgDocFor,
  orgDocRequest,
  orgDocsFor,
  orgDocsRequest
} from "./docs"

const decodeTree = Schema.decodeUnknownSync(DocTree)
const encodeTree = Schema.encodeSync(DocTree)
const encodeDoc = Schema.encodeUnknownSync(Doc)
const encodeSpaces = Schema.encodeSync(Schema.Array(DocSpaceSummary))
const id = Schema.decodeSync(DocId)
const fetchStub = stubFetch()

const page = (docId: string, parentId: string | null) => ({
  id: docId,
  parentId,
  title: docId,
  updatedAt: null,
  pinned: false,
  space: { kind: "project", projectSlug: "web" },
  canWrite: true
})

it("deletes a page with its subpages at once, then recounts the spaces", async () => {
  let docs = decodeTree({
    docs: [
      page("guides00", null),
      page("setup000", "guides00"),
      page("about000", null)
    ]
  })
  let answer: (() => void) | undefined
  fetchStub.set((input) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : String(input),
      "http://localhost"
    )
    if (pathname.endsWith("/docs/spaces"))
      return Promise.resolve(
        Response.json(
          encodeSpaces([
            {
              kind: "project",
              projectSlug: "web",
              docCount: docs.docs.length,
              canWrite: true
            }
          ])
        )
      )
    if (pathname.endsWith("/docs"))
      return Promise.resolve(Response.json(encodeTree(docs)))
    return new Promise((resolve) => {
      answer = () => {
        docs = { docs: docs.docs.filter((doc) => doc.id === "about000") }
        resolve(new Response(null, { status: 204 }))
      }
    })
  })
  const registry = AtomRegistry.make()
  const req = orgDocsRequest("acme")
  const titles = () =>
    AsyncResult.map(registry.get(orgDocsFor(req)), (tree) =>
      tree.docs.map((doc) => doc.title)
    )
  const count = () =>
    AsyncResult.map(
      registry.get(docSpacesFor(docSpacesRequest("acme"))),
      projectDocCount
    )
  registry.mount(orgDocsFor(req))
  registry.mount(docSpacesFor(docSpacesRequest("acme")))
  try {
    await vi.waitFor(() => {
      expect(titles()).toMatchObject({ _tag: "Success", waiting: false })
      expect(count()).toMatchObject({ value: 3 })
    })
    const mutation = deleteOrgDoc({ req, id: id("guides00") })
    registry.mount(mutation)
    registry.set(mutation, { subpages: [id("setup000")] })
    expect(titles()).toMatchObject({ value: ["about000"] })
    await vi.waitFor(() => expect(answer).toBeDefined())
    answer?.()
    await vi.waitFor(() => expect(count()).toMatchObject({ value: 1 }))
    expect(titles()).toMatchObject({ value: ["about000"] })
  } finally {
    registry.dispose()
  }
})

it("moves a page with its subpages to another space at once, then reloads the pages it took along", async () => {
  const general = { kind: "general" }
  let docs = decodeTree({
    docs: [page("guides00", null), page("setup000", "guides00")]
  })
  const requests: Array<unknown> = []
  let answer: (() => void) | undefined
  const opened = (docId: string) => ({
    ...docs.docs.find((doc) => doc.id === docId),
    content: "",
    createdBy: null,
    createdAt: null
  })
  fetchStub.set(async (input, init) => {
    const request = new Request(
      input instanceof Request
        ? input
        : new URL(String(input), "http://localhost"),
      init
    )
    const { pathname } = new URL(request.url)
    if (pathname.endsWith("/docs")) return Response.json(encodeTree(docs))
    if (request.method === "GET")
      return Response.json(encodeDoc(opened(pathname.split("/").at(-1) ?? "")))
    requests.push(await request.json())
    return new Promise((resolve) => {
      answer = () => {
        docs = decodeTree({
          docs: docs.docs.map((doc) => ({ ...doc, space: general }))
        })
        resolve(Response.json(encodeDoc(opened("guides00"))))
      }
    })
  })
  const registry = AtomRegistry.make()
  const req = orgDocsRequest("acme")
  const subpage = orgDocFor(orgDocRequest("acme", id("setup000")))
  const kinds = () =>
    AsyncResult.map(registry.get(orgDocsFor(req)), (tree) =>
      tree.docs.map((doc) => doc.space.kind)
    )
  registry.mount(orgDocsFor(req))
  registry.mount(subpage)
  try {
    await vi.waitFor(() => {
      expect(kinds()).toMatchObject({ value: ["project", "project"] })
      expect(registry.get(subpage)).toMatchObject({
        value: { space: { kind: "project" } }
      })
    })
    const mutation = moveOrgDoc({ req, id: id("guides00") })
    registry.mount(mutation)
    registry.set(mutation, {
      to: { parentId: null, targetSpace: "general" },
      subpages: [id("setup000")]
    })
    expect(kinds()).toMatchObject({ value: ["general", "general"] })
    await vi.waitFor(() => expect(answer).toBeDefined())
    expect(requests).toEqual([{ parentId: null, targetSpace: "general" }])
    answer?.()
    await vi.waitFor(() =>
      expect(registry.get(subpage)).toMatchObject({
        value: { space: { kind: "general" } }
      })
    )
    expect(kinds()).toMatchObject({ value: ["general", "general"] })
  } finally {
    registry.dispose()
  }
})

it("reloads doc spaces and org docs when the org's projects change", async () => {
  let spacesFetches = 0
  let docsFetches = 0
  fetchStub.set((input) => {
    const { pathname } = new URL(
      input instanceof Request ? input.url : String(input),
      "http://localhost"
    )
    if (pathname.endsWith("/docs/spaces")) {
      spacesFetches += 1
      return Promise.resolve(
        Response.json(
          encodeSpaces([
            {
              kind: "project",
              projectSlug: "web",
              docCount: 0,
              canWrite: true
            }
          ])
        )
      )
    }
    docsFetches += 1
    return Promise.resolve(Response.json(encodeTree(decodeTree({ docs: [] }))))
  })
  const registry = AtomRegistry.make()
  const spacesAtom = docSpacesFor(docSpacesRequest("acme"))
  const docsAtom = orgDocsFor(orgDocsRequest("acme"))
  const invalidateProjects = Api.runtime.fn(() =>
    Reactivity.invalidate([Keys.projects("acme")])
  )
  registry.mount(spacesAtom)
  registry.mount(docsAtom)
  registry.mount(invalidateProjects)
  try {
    await vi.waitFor(() => {
      expect(spacesFetches).toBe(1)
      expect(docsFetches).toBe(1)
    })
    registry.set(invalidateProjects, undefined)
    await vi.waitFor(() => {
      expect(spacesFetches).toBe(2)
      expect(docsFetches).toBe(2)
    })
  } finally {
    registry.dispose()
  }
})
