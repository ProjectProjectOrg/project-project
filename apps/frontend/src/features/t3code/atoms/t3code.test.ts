import {
  type T3CodeLaunchSettings,
  type T3CodeOrgProjects,
  UpdateT3CodeLaunchSettingsInput
} from "@pp/shared"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"

import {
  setT3CodeProjectAtom,
  t3codeLaunchSettingsAtom,
  t3codeLaunchSettingsRequest,
  t3codeOrgProjectsAtom,
  t3codeOrgProjectsRequest,
  updateT3CodeLaunchSettingsAtom
} from "./t3code"

const fetchStub = stubFetch()
const decodeSettings = Schema.decodeUnknownSync(UpdateT3CodeLaunchSettingsInput)

const requestOf = (input: RequestInfo | URL, init?: RequestInit) =>
  input instanceof Request ? input : new Request(input, init)

it("saves quick launch-setting edits in order so the last edit wins", async () => {
  let served: T3CodeLaunchSettings = {
    promptTemplate: null,
    defaultPromptTemplate: "Work on {{ticket}}",
    modelSelection: null,
    runtimeMode: null,
    workspace: "worktree"
  }
  const puts: Array<
    Readonly<{ payload: UpdateT3CodeLaunchSettingsInput; succeed: () => void }>
  > = []
  fetchStub.set(async (input, init) => {
    const request = requestOf(input, init)
    if (request.method !== "PUT") return Response.json(served)
    const payload = decodeSettings(await request.json())
    return new Promise<Response>((resolve) => {
      puts.push({
        payload,
        succeed: () => {
          served = { ...served, ...payload }
          resolve(Response.json(served))
        }
      })
    })
  })
  const req = t3codeLaunchSettingsRequest()
  const view = t3codeLaunchSettingsAtom(req)
  const save = updateT3CodeLaunchSettingsAtom(req)
  const registry = AtomRegistry.make()
  try {
    registry.mount(view)
    registry.mount(save)
    await vi.waitFor(() =>
      expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
    )
    const settings: UpdateT3CodeLaunchSettingsInput = {
      promptTemplate: null,
      modelSelection: null,
      runtimeMode: null,
      workspace: "worktree"
    }
    registry.set(save, { ...settings, runtimeMode: "auto" })
    await vi.waitFor(() => expect(puts).toHaveLength(1))
    registry.set(save, { ...settings, runtimeMode: "full-access" })
    await new Promise<void>((resolve) =>
      registry.schedulerAsync.makeDispatcher().scheduleTask(resolve, 0)
    )
    expect(puts).toHaveLength(1)
    puts[0].succeed()
    await vi.waitFor(() => expect(puts).toHaveLength(2))
    puts[1].succeed()
    await vi.waitFor(() => expect(registry.get(save).waiting).toBe(false))
    expect(served.runtimeMode).toBe("full-access")
    expect(registry.get(view)).toMatchObject({
      value: { runtimeMode: "full-access" }
    })
  } finally {
    registry.dispose()
  }
})

it("shows a failed project link only on that project's row", async () => {
  const t3Web = { environmentId: "laptop", id: "t3-web", title: "web" }
  const projects: T3CodeOrgProjects = {
    environments: [{ id: "laptop", label: "Laptop", status: "connected" }],
    t3Projects: [{ ...t3Web, repository: null, faviconPath: null }],
    projects: ["web", "api"].map((slug) => ({
      slug,
      name: slug,
      chosen: null,
      suggested: null,
      matches: []
    }))
  }
  fetchStub.set(async (input, init) =>
    requestOf(input, init).method === "PUT"
      ? Response.json({ message: "boom" }, { status: 500 })
      : Response.json(projects)
  )
  const req = t3codeOrgProjectsRequest("acme")
  const view = t3codeOrgProjectsAtom(req)
  const web = setT3CodeProjectAtom({ req, slug: "web" })
  const api = setT3CodeProjectAtom({ req, slug: "api" })
  const registry = AtomRegistry.make()
  try {
    registry.mount(view)
    registry.mount(web)
    registry.mount(api)
    await vi.waitFor(() =>
      expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
    )
    registry.set(web, { project: t3Web })
    await vi.waitFor(() =>
      expect(AsyncResult.isFailure(registry.get(web))).toBe(true)
    )
    expect(AsyncResult.isInitial(registry.get(api))).toBe(true)
  } finally {
    registry.dispose()
  }
})
