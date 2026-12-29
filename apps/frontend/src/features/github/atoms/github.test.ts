import { GitHubError, TicketDetail, TicketId } from "@pp/shared"
import type { GitStatesResponse } from "@pp/shared"
import { makeTicketDetail } from "@pp/shared/tickets/testing"
import * as Option from "effect/Option"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { describe, expect, it, vi } from "vitest"

import { stubFetch } from "@/api/testFetch"
import { disconnectPersonalGithub, me } from "@/features/auth/atoms/auth"
import { project, projectRequest } from "@/features/projects/atoms/projects"

import {
  branches,
  branchesRequest,
  clearBranch,
  deleteGithubApp,
  deleteGithubInstallation,
  connectGithub,
  createBranch,
  githubIntegration,
  githubOrgRequest,
  moreBranchPages,
  projectGitStates,
  stackBranch,
  ticketGitState,
  unstackBranch
} from "./github"

const { listAccounts, unlinkAccount } = vi.hoisted(() => ({
  listAccounts: vi.fn<
    () => Promise<
      Readonly<{
        data: ReadonlyArray<Readonly<{ id: string; providerId: string }>>
        error: null
      }>
    >
  >(),
  unlinkAccount:
    vi.fn<() => Promise<Readonly<{ data: { status: boolean }; error: null }>>>()
}))

// oxlint-disable-next-line anti-slop/no-module-mocking, typescript/no-floating-promises -- better-auth's client keeps the fetch it finds at import, before a test can stub it; bun hoists vi.mock, where it cannot be awaited
vi.mock("@/services/AuthClient", () => ({
  authClient: { listAccounts, unlinkAccount }
}))

const fetchStub = stubFetch()

const pathOf = (input: RequestInfo | URL) =>
  new URL(
    input instanceof Request ? input.url : String(input),
    "http://localhost"
  ).pathname

const pending = () => new Promise<Response>(() => {})

const req = projectRequest("acme", "app")
const ticketId = TicketId.make("T-1")

const noBranch: GitStatesResponse = {
  states: { "T-1": { tag: "no_branch", baseBranch: "main" } },
  transitioned: [],
  tokenStatus: "ok",
  repoStatus: "ok",
  refreshStatus: "fresh"
}

const prOpen: GitStatesResponse = {
  states: {
    "T-1": {
      tag: "pr_open",
      branch: "feat/T-1",
      baseBranch: "main",
      number: 80,
      url: "https://github.com/acme/app/pull/80",
      draft: false,
      title: "Add the thing",
      checks: "passing"
    }
  },
  transitioned: [],
  tokenStatus: "ok",
  repoStatus: "ok",
  refreshStatus: "fresh"
}

const rateLimited: GitStatesResponse = {
  ...prOpen,
  states: {
    "T-1": {
      tag: "pr_open",
      branch: "feat/T-1",
      baseBranch: "main",
      number: 80,
      url: "https://github.com/acme/app/pull/80",
      draft: false,
      title: "",
      checks: "none"
    }
  },
  refreshStatus: "rate_limited"
}

const encodeTicketDetail = Schema.encodeSync(TicketDetail)

const ticketDetail = (overrides: Partial<TicketDetail> = {}) =>
  encodeTicketDetail(
    makeTicketDetail({
      branch: "feat/T-1",
      gitState: { tag: "branch_no_pr", name: "feat/T-1", baseBranch: "main" },
      ...overrides
    })
  )

const user = {
  id: "user-1",
  email: "sam@example.com",
  name: "Sam",
  username: null,
  image: null,
  createdAt: "2026-09-15T10:00:00.000Z",
  activeOrgSlug: "acme",
  instanceAdmin: false,
  personalGithub: { connected: true },
  settings: {
    avatarSource: null,
    editorPreference: "github",
    chipColors: "flat",
    timeZone: null
  },
  personalEverhour: {
    connected: false,
    everhourUserId: null,
    name: null,
    email: null,
    lastVerifiedAt: null,
    lastCheckError: null
  },
  avatarOptions: []
}

const projectDetail = (
  github: Readonly<{
    repoId: string
    repoOwner: string
    repoName: string
    defaultBaseBranch: string | null
  }> | null
) => ({
  org: "acme",
  slug: "app",
  key: "APP",
  name: "App",
  icon: "A",
  color: "#123456",
  banner: null,
  iconImage: null,
  createdBy: "user-1",
  createdAt: "2026-01-01T00:00:00.000Z",
  github,
  githubRepos: github === null ? [] : [github],
  setup: {
    workflowReviewedAt: null,
    invitePeopleDismissedAt: null,
    connectGithubDismissedAt: null
  },
  body: "",
  members: [],
  pendingMembers: [],
  permissions: {}
})

const repoA = {
  repoId: "repo-a",
  repoOwner: "acme",
  repoName: "app",
  defaultBaseBranch: "main"
}

const repoB = {
  repoId: "repo-b",
  repoOwner: "acme",
  repoName: "other",
  defaultBaseBranch: "main"
}

const integration = {
  status: "active",
  apps: [],
  installations: [
    {
      id: "installation-1",
      appId: null,
      status: "active",
      accountLogin: "acme",
      accountType: "Organization",
      projectAccess: "all",
      projectSlugs: [],
      lastCheckedAt: null,
      lastCheckError: null
    }
  ]
}

describe("createBranch", () => {
  it("paints the branch immediately and holds it until the refetch lands", async () => {
    let served: GitStatesResponse = noBranch
    let finishCreate: ((response: Response) => void) | undefined
    let finishRefetch: ((response: Response) => void) | undefined
    let gitStateCalls = 0
    fetchStub.set((input, init) => {
      const path = pathOf(input)
      if (path.endsWith("/branch") && init?.method === "POST") {
        return new Promise<Response>((resolve) => {
          finishCreate = resolve
        })
      }
      if (path.endsWith("/git-states")) {
        gitStateCalls += 1
        if (gitStateCalls === 1) return Promise.resolve(Response.json(served))
        return new Promise<Response>((resolve) => {
          finishRefetch = resolve
        })
      }
      return pending()
    })

    const view = projectGitStates(req)
    const mutation = createBranch({ req, id: ticketId })
    const registry = AtomRegistry.make()
    registry.mount(view)
    registry.mount(mutation)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )

      registry.set(mutation, { name: "feat/T-1", baseBranch: "main" })
      const optimistic = registry.get(view)
      if (!AsyncResult.isSuccess(optimistic)) throw new Error("no git states")
      expect(optimistic.waiting).toBe(true)
      expect(optimistic.value.states["T-1"]).toEqual({
        tag: "branch_pending",
        name: "feat/T-1",
        baseBranch: "main",
        pendingOperation: "create"
      })

      served = {
        ...noBranch,
        states: {
          "T-1": { tag: "branch_no_pr", name: "feat/T-1", baseBranch: "main" }
        }
      }
      finishCreate?.(Response.json(ticketDetail()))

      await vi.waitFor(() => expect(finishRefetch).toBeDefined())
      const held = registry.get(view)
      if (!AsyncResult.isSuccess(held)) throw new Error("no git states")
      expect(held.value.states["T-1"]).toMatchObject({ name: "feat/T-1" })
      expect(held.value.states["T-1"]?.tag).not.toBe("no_branch")

      finishRefetch?.(Response.json(served))
      await vi.waitFor(() => {
        const settled = registry.get(view)
        if (!AsyncResult.isSuccess(settled)) throw new Error("no git states")
        expect(settled.waiting).toBe(false)
        expect(settled.value.states["T-1"]).toEqual({
          tag: "branch_no_pr",
          name: "feat/T-1",
          baseBranch: "main"
        })
      })
    } finally {
      registry.dispose()
    }
  })
})

describe("clearBranch", () => {
  it("drops the ticket's stack with its branch", async () => {
    const stacked: GitStatesResponse = {
      ...noBranch,
      states: {
        "T-1": { tag: "branch_no_pr", name: "feat/T-1", baseBranch: "main" }
      },
      stacks: {
        "T-1": [
          {
            branch: "feat/T-1-ui",
            base: "feat/T-1",
            depth: 1,
            pr: null,
            deleted: false
          }
        ]
      }
    }
    let finishClear: ((response: Response) => void) | undefined
    let gitStateCalls = 0
    fetchStub.set((input, init) => {
      const path = pathOf(input)
      if (path.endsWith("/branch") && init?.method === "DELETE") {
        return new Promise<Response>((resolve) => {
          finishClear = resolve
        })
      }
      if (path.endsWith("/git-states")) {
        gitStateCalls += 1
        if (gitStateCalls === 1) return Promise.resolve(Response.json(stacked))
        return pending()
      }
      return pending()
    })

    const view = projectGitStates(req)
    const mutation = clearBranch({ req, id: ticketId })
    const registry = AtomRegistry.make()
    registry.mount(view)
    registry.mount(mutation)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )

      registry.set(mutation, undefined)
      const optimistic = registry.get(view)
      if (!AsyncResult.isSuccess(optimistic)) throw new Error("no git states")
      expect(optimistic.value.stacks?.["T-1"]).toEqual([])

      finishClear?.(
        Response.json(
          ticketDetail({
            branch: null,
            gitState: { tag: "no_branch", baseBranch: "main" }
          })
        )
      )
      await vi.waitFor(() => {
        const cleared = registry.get(view)
        if (!AsyncResult.isSuccess(cleared)) throw new Error("no git states")
        expect(cleared.value.states["T-1"]).toEqual({
          tag: "no_branch",
          baseBranch: "main"
        })
        expect(cleared.value.stacks?.["T-1"]).toEqual([])
      })
    } finally {
      registry.dispose()
    }
  })
})

describe("projectGitStates", () => {
  it("keeps the prior PR title when the server reports a rate-limited read", async () => {
    let served: GitStatesResponse = prOpen
    fetchStub.set((input) => {
      const path = pathOf(input)
      if (path.endsWith("/git-states")) {
        return Promise.resolve(Response.json(served))
      }
      return pending()
    })

    const view = projectGitStates(req)
    const registry = AtomRegistry.make()
    registry.mount(view)
    try {
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no git states")
        expect(result.value.states["T-1"]).toMatchObject({
          title: "Add the thing"
        })
      })

      served = rateLimited
      registry.refresh(view)

      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no git states")
        expect(result.value.refreshStatus).toBe("rate_limited")
      })
      const merged = registry.get(view)
      if (!AsyncResult.isSuccess(merged)) throw new Error("no git states")
      expect(merged.value.states["T-1"]).toMatchObject({
        title: "Add the thing",
        checks: "passing"
      })
    } finally {
      registry.dispose()
    }
  })
})

describe("ticketGitState", () => {
  it("leaves a ticket's subscribers alone when a poll changes only another ticket", async () => {
    let served: GitStatesResponse = {
      ...prOpen,
      states: { ...prOpen.states, "T-2": noBranch.states["T-1"] }
    }
    fetchStub.set((input) =>
      pathOf(input).endsWith("/git-states")
        ? Promise.resolve(Response.json(served))
        : pending()
    )

    const first = ticketGitState({ req, id: ticketId })
    const second = ticketGitState({ req, id: TicketId.make("T-2") })
    const registry = AtomRegistry.make()
    const firstChanges = vi.fn<() => void>()
    registry.mount(second)
    try {
      await vi.waitFor(() => expect(registry.get(second).loaded).toBe(true))
      expect(registry.get(first).loaded).toBe(true)
      registry.subscribe(first, firstChanges)

      served = {
        ...served,
        states: { ...served.states, "T-2": prOpen.states["T-1"] }
      }
      registry.refresh(projectGitStates(req))

      await vi.waitFor(() => {
        const git = registry.get(second)
        expect(git.loaded && Option.getOrUndefined(git.state)?.tag).toBe(
          "pr_open"
        )
      })
      expect(firstChanges).not.toHaveBeenCalled()
    } finally {
      registry.dispose()
    }
  })
})

describe("removing GitHub access", () => {
  it.each(["app", "installation"])(
    "refreshes cached project and GitHub reads after %s removal",
    async (kind) => {
      let connected = true
      fetchStub.set((input, init) => {
        const path = pathOf(input)
        if (init?.method === "DELETE") {
          connected = false
          return Promise.resolve(
            Response.json({
              status: "not_connected",
              apps: [],
              installations: []
            })
          )
        }
        if (path.endsWith("/projects/app"))
          return Promise.resolve(
            Response.json(projectDetail(connected ? repoA : null))
          )
        if (path.endsWith("/git-states"))
          return Promise.resolve(
            Response.json(
              connected
                ? prOpen
                : { ...noBranch, states: {}, repoStatus: "not_connected" }
            )
          )
        if (path.endsWith("/github/branches"))
          return Promise.resolve(
            Response.json({
              items: connected
                ? [{ name: "feat/T-1", isProtected: false }]
                : [],
              nextCursor: null,
              totalCount: connected ? 1 : 0
            })
          )
        if (path.endsWith("/integrations/github"))
          return Promise.resolve(Response.json(integration))
        return pending()
      })
      const detail = project(req)
      const states = projectGitStates(req)
      const branchView = branches(branchesRequest("acme", "app", ""))
      const orgReq = githubOrgRequest("acme")
      const mutation =
        kind === "app"
          ? deleteGithubApp({ req: orgReq, appId: "app-1" })
          : deleteGithubInstallation({
              req: orgReq,
              installationId: "installation-1"
            })
      const registry = AtomRegistry.make()
      registry.mount(detail)
      registry.mount(states)
      registry.mount(branchView)
      registry.mount(githubIntegration(orgReq))
      registry.mount(mutation)
      try {
        await vi.waitFor(() => {
          const value = registry.get(detail)
          if (!AsyncResult.isSuccess(value)) throw new Error("no project")
          expect(value.value.github?.repoId).toBe("repo-a")
          expect(AsyncResult.isSuccess(registry.get(states))).toBe(true)
          expect(AsyncResult.isSuccess(registry.get(branchView))).toBe(true)
        })
        registry.set(mutation, undefined)
        await vi.waitFor(() => {
          const value = registry.get(detail)
          const git = registry.get(states)
          const available = registry.get(branchView)
          if (
            !AsyncResult.isSuccess(value) ||
            !AsyncResult.isSuccess(git) ||
            !AsyncResult.isSuccess(available)
          )
            throw new Error("reads not ready")
          expect(value.value.github).toBeNull()
          expect(git.value.repoStatus).toBe("not_connected")
          expect(available.value.items).toEqual([])
        })
      } finally {
        registry.dispose()
      }
    }
  )
})

describe("disconnectPersonalGithub", () => {
  it("refreshes the github reads through the github auth key", async () => {
    let integrationCalls = 0
    listAccounts.mockResolvedValue({
      data: [{ id: "account-1", providerId: "github" }],
      error: null
    })
    unlinkAccount.mockResolvedValue({ data: { status: true }, error: null })
    fetchStub.set((input) => {
      const path = pathOf(input)
      if (path.endsWith("/me")) return Promise.resolve(Response.json(user))
      if (path.endsWith("/integrations/github")) {
        integrationCalls += 1
        return Promise.resolve(Response.json(integration))
      }
      return pending()
    })

    const view = githubIntegration(githubOrgRequest("acme"))
    const registry = AtomRegistry.make()
    registry.mount(me())
    registry.mount(view)
    try {
      await vi.waitFor(() => {
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
        expect(integrationCalls).toBe(1)
      })

      registry.set(disconnectPersonalGithub, undefined)

      await vi.waitFor(() => expect(unlinkAccount).toHaveBeenCalled())
      await vi.waitFor(() => expect(integrationCalls).toBe(2))
    } finally {
      registry.dispose()
    }
  })
})

describe("branches", () => {
  it("stops serving the previous repository's branches once the repo changes", async () => {
    let branchCalls = 0
    let finishBranches: ((response: Response) => void) | undefined
    fetchStub.set((input, init) => {
      const path = pathOf(input)
      if (path.endsWith("/github/branches")) {
        branchCalls += 1
        if (branchCalls === 1) {
          return Promise.resolve(
            Response.json({
              items: [{ name: "feat/only-in-repo-a", isProtected: false }],
              nextCursor: null,
              totalCount: 1
            })
          )
        }
        return new Promise<Response>((resolve) => {
          finishBranches = resolve
        })
      }
      if (path.endsWith("/github") && init?.method === "POST") {
        return Promise.resolve(Response.json(projectDetail(repoB)))
      }
      if (path.endsWith("/projects/app")) {
        return Promise.resolve(Response.json(projectDetail(repoA)))
      }
      return pending()
    })

    const view = branches(branchesRequest("acme", "app", ""))
    const connect = connectGithub(req)
    const registry = AtomRegistry.make()
    registry.mount(view)
    registry.mount(connect)
    try {
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no branches")
        expect(result.value.items).toHaveLength(1)
      })

      registry.set(connect, {
        repoId: repoB.repoId,
        repoOwner: repoB.repoOwner,
        repoName: repoB.repoName,
        defaultBaseBranch: repoB.defaultBaseBranch
      })

      await vi.waitFor(() => expect(finishBranches).toBeDefined())
      expect(AsyncResult.isWaiting(registry.get(view))).toBe(true)

      finishBranches?.(
        Response.json({ items: [], nextCursor: null, totalCount: 0 })
      )
      await vi.waitFor(() => {
        const settled = registry.get(view)
        if (!AsyncResult.isSuccess(settled)) throw new Error("no branches")
        expect(settled.waiting).toBe(false)
        expect(settled.value.items).toEqual([])
      })
    } finally {
      registry.dispose()
    }
  })
})

describe("branch pages", () => {
  it("appends the next page once another page is requested", async () => {
    let finishSecond: ((response: Response) => void) | undefined
    const cursors: Array<string | null> = []
    fetchStub.set((input) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        "http://localhost"
      )
      if (!url.pathname.endsWith("/github/branches")) return pending()
      const after = url.searchParams.get("after")
      cursors.push(after)
      if (after === null) {
        return Promise.resolve(
          Response.json({
            items: [{ name: "main", isProtected: true }],
            nextCursor: "cursor-1",
            totalCount: 2
          })
        )
      }
      return new Promise<Response>((resolve) => {
        finishSecond = resolve
      })
    })

    const branchesReq = branchesRequest("acme", "app", "")
    const view = branches(branchesReq)
    const registry = AtomRegistry.make()
    registry.mount(view)
    try {
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no branches")
        expect(result.value).toEqual({
          items: [{ name: "main", isProtected: true }],
          totalCount: 2,
          hasMore: true,
          loadingMore: false,
          loadMoreFailed: false
        })
      })

      registry.set(moreBranchPages(branchesReq), 1)

      await vi.waitFor(() => expect(finishSecond).toBeDefined())
      const loading = registry.get(view)
      if (!AsyncResult.isSuccess(loading)) throw new Error("no branches")
      expect(loading.value.loadingMore).toBe(true)

      finishSecond?.(
        Response.json({
          items: [{ name: "feat/next", isProtected: false }],
          nextCursor: null,
          totalCount: 2
        })
      )
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no branches")
        expect(result.value).toEqual({
          items: [
            { name: "main", isProtected: true },
            { name: "feat/next", isProtected: false }
          ],
          totalCount: 2,
          hasMore: false,
          loadingMore: false,
          loadMoreFailed: false
        })
      })
      expect(cursors).toEqual([null, "cursor-1"])
    } finally {
      registry.dispose()
    }
  })
})

describe("branch page failures", () => {
  it("reports a failed later page and refetches it on refresh", async () => {
    let secondPageCalls = 0
    fetchStub.set((input) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        "http://localhost"
      )
      if (!url.pathname.endsWith("/github/branches")) return pending()
      if (url.searchParams.get("after") === null) {
        return Promise.resolve(
          Response.json({
            items: [{ name: "main", isProtected: false }],
            nextCursor: "cursor-1",
            totalCount: 2
          })
        )
      }
      secondPageCalls += 1
      return Promise.resolve(
        secondPageCalls === 1
          ? Response.json(new GitHubError({ message: "boom" }), { status: 424 })
          : Response.json({
              items: [{ name: "feat/next", isProtected: false }],
              nextCursor: null,
              totalCount: 2
            })
      )
    })

    const branchesReq = branchesRequest("acme", "app", "")
    const view = branches(branchesReq)
    const registry = AtomRegistry.make()
    registry.mount(view)
    try {
      await vi.waitFor(() => {
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      })
      registry.set(moreBranchPages(branchesReq), 1)
      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no branches")
        expect(result.value.loadMoreFailed).toBe(true)
        expect(result.value.hasMore).toBe(true)
      })

      registry.refresh(view)

      await vi.waitFor(() => {
        const result = registry.get(view)
        if (!AsyncResult.isSuccess(result)) throw new Error("no branches")
        expect(result.value.items.map((item) => item.name)).toEqual([
          "main",
          "feat/next"
        ])
        expect(result.value.loadMoreFailed).toBe(false)
      })
      expect(secondPageCalls).toBe(2)
    } finally {
      registry.dispose()
    }
  })
})

describe.each([
  ["stackBranch", stackBranch, "/stacked-branches"],
  ["unstackBranch", unstackBranch, "/stacked-branches/remove"]
] as const)("%s confirmed stack", (name, mutationFor, endpoint) => {
  it("preserves matching PR details until the enriched refetch arrives", async () => {
    const pr = {
      number: 81,
      url: "https://github.com/acme/app/pull/81",
      title: "Keep stack details",
      state: "open",
      draft: false,
      landed: false,
      checks: "failing"
    } as const
    const layer = {
      branch: "feat/stack",
      base: "feat/T-1",
      depth: 1,
      deleted: false,
      pr
    }
    const other = { ...layer, branch: "feat/other", pr: null }
    const initial: GitStatesResponse = {
      ...noBranch,
      stacks: { "T-1": name === "stackBranch" ? [layer] : [layer, other] }
    }
    const remaining = name === "stackBranch" ? [other] : []
    let reads = 0
    fetchStub.set((input) => {
      const path = pathOf(input)
      if (path.endsWith(endpoint))
        return Promise.resolve(
          Response.json(
            ticketDetail({
              stack: [
                { ...layer, pr: { ...pr, title: "", checks: null } },
                ...remaining
              ]
            })
          )
        )
      if (path.endsWith("/git-states")) {
        reads += 1
        return reads === 1 ? Promise.resolve(Response.json(initial)) : pending()
      }
      return pending()
    })
    const registry = AtomRegistry.make()
    const view = projectGitStates(req)
    const mutation = mutationFor({ req, id: ticketId })
    registry.mount(view)
    registry.mount(mutation)
    try {
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(view))).toBe(true)
      )
      registry.set(mutation, { name: "feat/other" })
      await vi.waitFor(() =>
        expect(AsyncResult.isSuccess(registry.get(mutation))).toBe(true)
      )
      expect(registry.get(view)).toMatchObject({
        value: { stacks: { "T-1": [layer, ...remaining] } }
      })
    } finally {
      registry.dispose()
    }
  })
})
