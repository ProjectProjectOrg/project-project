// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import * as Registry from "effect/reactivity/AtomRegistry"
import { afterEach, expect, it } from "vitest"

import { stubFetch } from "@/api/testFetch"

import { useSaveTimeZone } from "./useSaveTimeZone"

const fetchStub = stubFetch()
const registry = Registry.make()

afterEach(() => {
  cleanup()
  registry.dispose()
})

it("saves the browser's time zone from any page in the organization, also when the first try fails", async () => {
  const settings = {
    avatarSource: null,
    editorPreference: "github",
    chipColors: "flat",
    timeZone: null
  }
  const user = {
    id: "u1",
    email: "u@example.test",
    name: "U",
    username: null,
    image: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    activeOrgSlug: "acme",
    personalGithub: { connected: false },
    personalEverhour: {
      connected: false,
      everhourUserId: null,
      name: null,
      email: null,
      lastVerifiedAt: null,
      lastCheckError: null
    },
    settings,
    avatarOptions: [],
    instanceAdmin: false
  }
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const saves: Array<unknown> = []
  fetchStub.set(async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init)
    if (request.method === "GET")
      return Response.json(request.url.endsWith("/projects") ? [] : user)
    saves.push(await request.json())
    return saves.length === 1
      ? new Response(null, { status: 503 })
      : Response.json({ ...settings, timeZone })
  })

  renderHook(() => useSaveTimeZone("acme"), {
    wrapper: ({ children }) => (
      <RegistryContext.Provider value={registry}>
        {children}
      </RegistryContext.Provider>
    )
  })

  await waitFor(() => expect(saves).toHaveLength(2), { timeout: 4000 })
  expect(saves).toStrictEqual([{ timeZone }, { timeZone }])
})
