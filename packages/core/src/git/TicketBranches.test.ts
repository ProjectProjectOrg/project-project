import { it } from "@effect/vitest"
import { BranchNotFound, ProjectScope, BranchLinkConflict } from "@pp/shared"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import { expect } from "vitest"

import { asUser } from "../activity/testing"
import * as GitHubTicketEvents from "../github/GitHubTicketEvents"
import {
  isoDate,
  ticketStatus,
  githubIntegration,
  makeTicketDocument,
  makeFakeTicketDocs,
  makeFakeProjects,
  makeFakeProjectGithub,
  makeFakeGitHub,
  makeFakeTicketIndex,
  ticketIndexProject,
  makeTicketsLayer,
  mergedPullRequest,
  stackLayer,
  twoRepositories
} from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import {
  DEFAULT_GIT_AUTOMATION_CONFIG,
  gitAutomationTestService
} from "./automationTesting"
import {
  gitTicketScheduleTestLayer,
  type MarkedDue
} from "./gitSyncScheduleTesting"
import { SYNC_PRIORITY } from "./syncSchedule"
import * as TicketBranches from "./TicketBranches"
import * as TicketBranchIndex from "./TicketBranchIndex"

it.effect("attachBranch makes the ticket due before anything else", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  const marked: Array<MarkedDue> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      branchExistsInstallation: () => Effect.succeed(true)
    }),
    gitTicketSchedule: gitTicketScheduleTestLayer(marked)
  })
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    yield* git.attachBranch("T-1", { name: "feat/T-1" })
    expect(marked).toEqual([
      {
        projectId: (yield* ProjectScope).projectId,
        ticketIds: ["T-1"],
        priority: SYNC_PRIORITY.user
      }
    ])
  }).pipe(Effect.provide(layer))
})

it.effect("attachBranch moves the ticket by the branch rule", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      branchExistsInstallation: () => Effect.succeed(true)
    }),
    gitAutomation: {
      ...DEFAULT_GIT_AUTOMATION_CONFIG,
      rules: {
        ...DEFAULT_GIT_AUTOMATION_CONFIG.rules,
        branch_linked: ticketStatus("in_progress")
      }
    }
  })
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    yield* git.attachBranch("T-1", { name: "feat/T-1" })
    expect(docs.documents.get("T-1")).toMatchObject({
      branch: "feat/T-1",
      status: ticketStatus("in_progress")
    })
  }).pipe(Effect.provide(layer))
})

it.effect("manual unlink waits for a webhook write and remains unlinked", () =>
  Effect.gen(function* () {
    const writeStarted = yield* Deferred.make<void>()
    const releaseWrite = yield* Deferred.make<void>()
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const coordinatedDocs: TicketDocs.TicketDocs["Service"] = {
      ...docs.service,
      update: (project, id, transform, options) =>
        docs.service.update(
          project,
          id,
          (document) =>
            Effect.gen(function* () {
              const next = yield* transform(document)
              if (next.pr === 42) {
                yield* Deferred.succeed(writeStarted, undefined)
                yield* Deferred.await(releaseWrite)
              }
              return next
            }),
          options
        )
    }
    const indexLayer = makeFakeTicketIndex(docs.documents)
    const layer = makeTicketsLayer(
      "T",
      Layer.succeed(TicketDocs.TicketDocs, coordinatedDocs),
      {
        projects: makeFakeProjects("T"),
        projectGithub: makeFakeProjectGithub({
          integration: () => Effect.succeed(githubIntegration)
        }),
        ticketIndex: indexLayer
      }
    )
    return yield* Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      const index = yield* TicketIndex.TicketIndex
      const ticketDocumentLock = yield* TicketDocumentLock.TicketDocumentLock
      const webhook = yield* Effect.forkChild(
        GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: coordinatedDocs,
            ticketIndex: index,
            ticketBranchIndex: yield* TicketBranchIndex.TicketBranchIndex,
            ticketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          {
            orgSlug: "org",
            slug: "p",
            organizationId: "org-1",
            projectId: "project-1",
            ticketId: "T-1",
            branch: "feat/T-1",
            repoId: "repo-1",
            isDefault: true
          },
          {
            installationId: "123",
            repositoryId: "repo-1",
            branch: "feat/T-1",
            number: 42,
            title: "First",
            body: "",
            state: "open",
            draft: false,
            updatedAt: null,
            baseBranch: "main",
            defaultBranch: "main"
          },
          "delivery-1"
        )
      )
      yield* Deferred.await(writeStarted)
      const unlink = yield* Effect.forkChild(git.clearBranch("T-1"))
      yield* Effect.yieldNow
      yield* Deferred.succeed(releaseWrite, undefined)
      yield* Fiber.join(webhook)
      yield* Fiber.join(unlink)
      expect(docs.documents.get("T-1")).toMatchObject({
        branch: null,
        pr: null,
        prState: null,
        branchAutoLinkDisabled: true
      })
    }).pipe(Effect.provide(Layer.merge(layer, indexLayer)))
  }).pipe(Effect.scoped)
)

it.effect("createBranch writes the branch to markdown", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", { branchAutoLinkDisabled: true })
  )
  const index = makeFakeTicketIndex(docs.documents)
  const createdBranches: Array<{
    readonly owner: string
    readonly repo: string
    readonly branch: string
    readonly base: string
    readonly userId: string
  }> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    github: makeFakeGitHub({
      createBranchAsUser: (owner, repo, branch, base, userId) =>
        Effect.sync(() => {
          createdBranches.push({ owner, repo, branch, base, userId })
          return { name: branch, sha: "sha-1" }
        })
    }),
    ticketIndex: index
  })

  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    const updated = yield* git.createBranch("T-1", {
      name: "feat/T-1"
    })

    expect(updated.branch).toBe("feat/T-1")
    expect(docs.documents.get("T-1")?.branchAutoLinkDisabled).toBe(false)
    expect(docs.documents.get("T-1")?.branch).toBe("feat/T-1")
    expect(createdBranches).toEqual([
      {
        owner: "acme",
        repo: "app",
        branch: "feat/T-1",
        base: "main",
        userId: "user-1"
      }
    ])
  }).pipe(Effect.provide(layer))
})

it.effect("clearBranch clears the branch in markdown", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
  const index = makeFakeTicketIndex(docs.documents)
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: index
  })

  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    const updated = yield* git.clearBranch("T-1")

    expect(updated.branch).toBeNull()
    expect(docs.documents.get("T-1")?.branch).toBeNull()
  }).pipe(Effect.provide(layer))
})

it.effect(
  "creating a branch preserves comments added during the GitHub request",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        createBranchAsUser: () =>
          docs.service
            .update(ticketIndexProject, "T-1", (document) =>
              Effect.succeed({
                ...document,
                commentsRegion: "Concurrent comment"
              })
            )
            .pipe(
              asUser("user-1"),
              Effect.as({ name: "feat/T-1", sha: "abc123" }),
              Effect.orDie
            )
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      yield* git.createBranch("T-1", {
        name: "feat/T-1"
      })
      expect(docs.documents.get("T-1")).toMatchObject({
        branch: "feat/T-1",
        commentsRegion: "Concurrent comment"
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "stackBranch adds a branch on top of the ticket's own and forgets it was ignored",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        ignoredBranches: ["feat/T-1-ui"]
      })
    )
    return Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      yield* git.stackBranch("T-1", { name: "feat/T-1-ui" })

      expect(docs.documents.get("T-1")).toMatchObject({
        branch: "feat/T-1",
        stack: [
          {
            branch: "feat/T-1-ui",
            base: "feat/T-1",
            pr: 43,
            prState: "open",
            prDraft: true
          }
        ],
        ignoredBranches: []
      })
    }).pipe(
      Effect.provide(
        stackLayer(docs, {
          fetchInstallationProjectStates: () =>
            Effect.succeed({
              defaultBranch: "main",
              openPullRequestText: new Map(),
              fetchedAt: isoDate("2026-04-01T00:00:00Z"),
              mergedPrsByBranch: new Map(),
              existingBranches: new Set(["feat/T-1-ui"]),
              prByBranch: new Map([
                [
                  "feat/T-1-ui",
                  {
                    ...mergedPullRequest("feat/T-1"),
                    state: "open",
                    draft: true,
                    number: 43
                  }
                ]
              ])
            })
        })
      )
    )
  }
)

it.effect("attachBranch refuses a branch already stacked on the ticket", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      stack: [{ branch: "feat/T-1-ui", base: "feat/T-1" }]
    })
  )
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    const failure = yield* Effect.flip(
      git.attachBranch("T-1", { name: "feat/T-1-ui" })
    )

    expect(failure).toEqual(
      new BranchLinkConflict({ kind: "already_on_ticket" })
    )
    expect(docs.documents.get("T-1")).toMatchObject({ branch: "feat/T-1" })
  }).pipe(Effect.provide(stackLayer(docs)))
})

it.effect("attachBranch rejects a branch stacked on another ticket", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      stack: [{ branch: "shared-ui", base: "feat/T-1" }]
    })
  )
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    expect(
      yield* Effect.flip(git.attachBranch("T-2", { name: "shared-ui" }))
    ).toEqual(new BranchLinkConflict({ kind: "on_other_ticket" }))
    expect(docs.documents.get("T-2")?.branch).toBeNull()
  }).pipe(Effect.provide(stackLayer(docs)))
})

it.effect("stackBranch records that a merged GitHub stack landed", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    yield* git.stackBranch("T-1", { name: "feat/T-1-ui" })

    expect(docs.documents.get("T-1")?.stack).toMatchObject([
      { branch: "feat/T-1-ui", prState: "merged", landed: true }
    ])
  }).pipe(
    Effect.provide(
      stackLayer(docs, {
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            existingBranches: new Set(["feat/T-1-ui"]),
            prByBranch: new Map([
              ["feat/T-1-ui", mergedPullRequest("feat/T-1", "main")]
            ])
          })
      })
    )
  )
})

it.effect("stackBranch refuses branches that can't be stacked", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2", "T-3"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      stack: [{ branch: "feat/T-1-ui" }]
    })
  )
  docs.documents.set("T-3", makeTicketDocument("T-3", { branch: "feat/T-3" }))
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    const failures = yield* Effect.forEach(
      [
        ["T-2", "feat/T-2-ui"],
        ["T-1", "feat/T-1"],
        ["T-1", "feat/T-1-ui"],
        ["T-1", "missing"],
        ["T-1", "feat/T-3"]
      ] as const,
      ([id, name]) => Effect.flip(git.stackBranch(id, { name }))
    )

    expect(failures).toEqual([
      new BranchLinkConflict({ kind: "no_branch" }),
      new BranchLinkConflict({ kind: "already_on_ticket" }),
      new BranchLinkConflict({ kind: "already_on_ticket" }),
      new BranchNotFound({ branch: "missing" }),
      new BranchLinkConflict({ kind: "on_other_ticket" })
    ])
  }).pipe(Effect.provide(stackLayer(docs)))
})

it.effect(
  "unstackBranch removes a stacked branch and ignores it from then on",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        stack: [{ branch: "feat/T-1-ui" }, { branch: "feat/T-1-docs" }]
      })
    )
    return Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      yield* git.unstackBranch("T-1", { name: "feat/T-1-ui" })
      const missing = yield* Effect.flip(
        git.unstackBranch("T-1", { name: "feat/T-1-ui" })
      )

      expect(docs.documents.get("T-1")).toMatchObject({
        stack: [{ branch: "feat/T-1-docs" }],
        ignoredBranches: ["feat/T-1-ui"]
      })
      expect(missing).toEqual(new BranchLinkConflict({ kind: "not_stacked" }))
    }).pipe(Effect.provide(stackLayer(docs)))
  }
)

it.effect("clearBranch drops the stack and the pull request base", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      pr: 41,
      prState: "open",
      prBase: "main",
      stack: [{ branch: "feat/T-1-ui" }]
    })
  )
  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    yield* git.clearBranch("T-1")

    const cleared = docs.documents.get("T-1")
    expect(cleared?.branch).toBeNull()
    expect(cleared?.stack).toEqual([])
    expect(cleared).not.toHaveProperty("prBase")
  }).pipe(Effect.provide(stackLayer(docs)))
})

it.effect("createBranch creates the branch in the repository asked for", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2"])
  const created: Array<string> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: twoRepositories,
    github: makeFakeGitHub({
      createBranchAsUser: (owner, repo, branch) =>
        Effect.sync(() => {
          created.push(`${owner}/${repo}:${branch}`)
          return { name: branch, sha: "sha-1" }
        })
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents)
  })

  return Effect.gen(function* () {
    const git = yield* TicketBranches.TicketBranches
    const second = yield* git.createBranch("T-1", {
      name: "feat/T-1",
      repoId: "repo-2"
    })
    const fallback = yield* git.createBranch("T-2", { name: "feat/T-2" })
    const unknown = yield* Effect.flip(
      git.createBranch("T-2", { name: "feat/T-2-b", repoId: "repo-9" })
    )

    expect(created).toEqual(["acme/api:feat/T-1", "acme/app:feat/T-2"])
    expect(second.repoId).toBe("repo-2")
    expect(docs.documents.get("T-1")?.repo).toBe("repo-2")
    expect(fallback.repoId).toBe("repo-1")
    expect(unknown).toMatchObject({
      _tag: "GitHubConnectionConflict",
      kind: "no_connection"
    })
  }).pipe(Effect.provide(layer))
})

it.effect.each(["createBranch", "attachBranch"] as const)(
  "%s requires an explicit repository when the ticket repository is disconnected",
  (operation) => {
    const docs = makeFakeTicketDocs([])
    const original = makeTicketDocument("T-1", {
      repo: "repo-gone",
      branch: "feat/T-1-old",
      stack: [{ branch: "feat/T-1-ui", base: "feat/T-1-old" }]
    })
    docs.documents.set("T-1", original)
    const requested: Array<string> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integrations: () => Effect.succeed([githubIntegration])
      }),
      github: makeFakeGitHub({
        createBranchAsUser: (owner, repo, branch) =>
          Effect.sync(() => {
            requested.push(`${owner}/${repo}`)
            return { name: branch, sha: "sha-1" }
          }),
        branchExistsInstallation: (_installation, owner, repo) =>
          Effect.sync(() => {
            requested.push(`${owner}/${repo}`)
            return true
          })
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents)
    })
    return Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      const error =
        operation === "createBranch"
          ? yield* Effect.flip(
              git.createBranch("T-1", { name: "feat/T-1-new" })
            )
          : yield* Effect.flip(
              git.attachBranch("T-1", { name: "feat/T-1-new" })
            )
      expect(error).toMatchObject({
        _tag: "GitHubConnectionConflict",
        kind: "no_connection"
      })
      expect(requested).toEqual([])
      expect(docs.documents.get("T-1")).toEqual(original)
      yield* git[operation]("T-1", { name: "feat/T-1-new", repoId: "repo-1" })
      expect(requested).toEqual(["acme/app"])
      expect(docs.documents.get("T-1")?.repo).toBe("repo-1")
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "createBranch drops the stack when the ticket moves to another repository",
  () => {
    const docs = makeFakeTicketDocs([])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        repo: "repo-1",
        branch: "feat/T-1",
        stack: [{ branch: "feat/T-1-ui", base: "feat/T-1" }]
      })
    )
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: twoRepositories,
      github: makeFakeGitHub({
        createBranchAsUser: (_owner, _repo, branch) =>
          Effect.succeed({ name: branch, sha: "sha-1" })
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents)
    })

    return Effect.gen(function* () {
      const git = yield* TicketBranches.TicketBranches
      yield* git.createBranch("T-1", { name: "feat/T-1-api", repoId: "repo-2" })

      expect(docs.documents.get("T-1")).toMatchObject({
        repo: "repo-2",
        branch: "feat/T-1-api"
      })
      expect(docs.documents.get("T-1")?.stack ?? []).toEqual([])
    }).pipe(Effect.provide(layer))
  }
)
