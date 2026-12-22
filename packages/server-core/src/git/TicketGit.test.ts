import { it } from "@effect/vitest"
import {
  BranchNotFound,
  GitHubTokenExpired,
  RateLimited,
  ProjectScope,
  BranchLinkConflict
} from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import { expect } from "vitest"

import { asUser, passthroughTicketActivity } from "../activity/testing"
import type * as GitHub from "../github/GitHub"
import * as GitHubTicketEvents from "../github/GitHubTicketEvents"
import { pullRequestSnapshotsTestLayer } from "../github/pullRequestSnapshotsTesting"
import * as Markdown from "../markdown/Markdown"
import { FinishedStatuses } from "../projects/FinishedStatuses"
import * as TicketServices from "../tickets/layer"
import {
  isoDate,
  ticketStatus,
  githubIntegration,
  secondGithubIntegration,
  makeTicketDocument,
  makeFakeTicketDocs,
  makeFakeProjects,
  makeFakeProjectGithub,
  makeFakeProjectMembers,
  scopeIn,
  testInfra,
  FakeDb,
  FakeGroups,
  makeFakeAttachments,
  makeFakeFigmaLinks,
  FakeUsers,
  FakeComments,
  makeFakeGitHub,
  entryFromDocument,
  makeFakeTicketIndex,
  makeRecordingTicketIndex,
  PassthroughLibrary,
  makeTicketsLayer
} from "../tickets/testing"
import * as TicketCommands from "../tickets/TicketCommands"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import {
  DEFAULT_GIT_AUTOMATION_CONFIG,
  gitAutomationTestLayer,
  gitAutomationTestService
} from "./automationTesting"
import {
  gitSyncScheduleTestLayer,
  gitTicketScheduleTestLayer,
  installationLimitsTestLayer,
  type MarkedDue,
  type Postponed
} from "./gitSyncScheduleTesting"
import type * as GitTicketSchedule from "./GitTicketSchedule"
import { SYNC_PRIORITY } from "./syncSchedule"
import * as TicketBranchIndex from "./TicketBranchIndex"
import * as TicketGit from "./TicketGit"

it.effect("syncGitStates fetches only distinct ticket branches", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2", "T-3", "T-4"])
  docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
  docs.documents.set("T-2", makeTicketDocument("T-2", { branch: "feat/T-1" }))
  docs.documents.set("T-3", makeTicketDocument("T-3", { branch: "bug/T-3" }))

  const fetchedBranches: string[][] = []
  const layer = TicketServices.layer.pipe(
    Layer.provide(gitAutomationTestLayer()),
    Layer.provide(PassthroughLibrary),
    Layer.provide(passthroughTicketActivity),
    Layer.provide(docs.layer),
    Layer.provide(makeFakeProjects("T")),
    Layer.provide(makeFakeProjectMembers()),
    Layer.provide(
      makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      })
    ),
    Layer.provide(FakeGroups),
    Layer.provide(FakeComments),
    Layer.provide(FakeUsers),
    Layer.provide(makeFakeAttachments()),
    Layer.provide(makeFakeFigmaLinks()),
    Layer.provide(
      makeFakeGitHub({
        fetchInstallationProjectStates: (
          _installationId,
          _owner,
          _name,
          branches
        ) => {
          if (branches.length > 0) fetchedBranches.push([...branches])
          return Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            existingBranches: new Set(["feat/T-1", "bug/T-3"]),
            prByBranch: new Map()
          })
        }
      })
    ),
    Layer.provide(makeFakeTicketIndex(docs.documents)),
    Layer.provide(FakeDb),
    Layer.provide(
      Layer.mergeAll(
        pullRequestSnapshotsTestLayer(),
        gitSyncScheduleTestLayer(),
        gitTicketScheduleTestLayer(),
        installationLimitsTestLayer()
      )
    ),
    Layer.provide(FinishedStatuses.baseline),
    Layer.provideMerge(testInfra())
  )

  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    const result = yield* git.syncGitStates()

    expect(fetchedBranches).toEqual([["feat/T-1", "bug/T-3"]])
    expect(result.states["T-1"]).toEqual({
      tag: "branch_no_pr",
      name: "feat/T-1",
      baseBranch: "main"
    })
    expect(result.states["T-4"]).toEqual({
      tag: "no_branch",
      baseBranch: "main"
    })
  }).pipe(Effect.provide(layer))
})

it.effect(
  "a background refresh reads the project once and fetches only due tickets",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    let reads = 0
    let fetches = 0
    const layer = TicketServices.layer.pipe(
      Layer.provide(gitAutomationTestLayer()),
      Layer.provide(PassthroughLibrary),
      Layer.provide(passthroughTicketActivity),
      Layer.provide(docs.layer),
      Layer.provide(makeFakeProjects("T")),
      Layer.provide(makeFakeProjectMembers()),
      Layer.provide(
        makeFakeProjectGithub({
          integration: () => Effect.succeed(githubIntegration)
        })
      ),
      Layer.provide(FakeGroups),
      Layer.provide(FakeComments),
      Layer.provide(FakeUsers),
      Layer.provide(makeFakeAttachments()),
      Layer.provide(makeFakeFigmaLinks()),
      Layer.provide(
        makeFakeGitHub({
          fetchInstallationProjectStates: () => {
            fetches += 1
            return Effect.succeed({
              defaultBranch: "main",
              openPullRequestText: new Map(),
              fetchedAt: isoDate("2026-04-01T00:00:00Z"),
              mergedPrsByBranch: new Map(),
              existingBranches: new Set(["feat/T-1"]),
              prByBranch: new Map()
            })
          }
        })
      ),
      Layer.provide(
        makeFakeTicketIndex(docs.documents, {
          gitEntries: () =>
            Effect.sync(() => {
              reads += 1
              return [...docs.documents.values()].map((document) =>
                entryFromDocument(document)
              )
            })
        })
      ),
      Layer.provide(FakeDb),
      Layer.provide(
        Layer.mergeAll(
          pullRequestSnapshotsTestLayer(),
          gitSyncScheduleTestLayer(),
          gitTicketScheduleTestLayer(),
          installationLimitsTestLayer()
        )
      ),
      Layer.provide(FinishedStatuses.baseline),
      Layer.provideMerge(testInfra())
    )

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.refreshDue(["T-1"])
      expect({ fetches, reads }).toEqual({ fetches: 1, reads: 1 })
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates skips a stale git write when a ticket branch changes during the fetch",
  () => {
    const clearedBranches: string[] = []
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", { branch: "feat/T-1-current" })
    )
    const indexedTicket = makeTicketDocument("T-1", {
      branch: "feat/T-1-old"
    })
    const layer = TicketServices.layer.pipe(
      Layer.provide(gitAutomationTestLayer()),
      Layer.provide(PassthroughLibrary),
      Layer.provide(passthroughTicketActivity),
      Layer.provide(docs.layer),
      Layer.provide(makeFakeProjects("T")),
      Layer.provide(makeFakeProjectMembers()),
      Layer.provide(
        makeFakeProjectGithub({
          integration: () => Effect.succeed(githubIntegration)
        })
      ),
      Layer.provide(FakeGroups),
      Layer.provide(FakeComments),
      Layer.provide(FakeUsers),
      Layer.provide(makeFakeAttachments()),
      Layer.provide(makeFakeFigmaLinks()),
      Layer.provide(
        makeFakeGitHub({
          fetchInstallationProjectStates: () =>
            Effect.succeed({
              defaultBranch: "main",
              mergedPrsByBranch: new Map(),
              openPullRequestText: new Map(),
              fetchedAt: isoDate("2026-04-01T00:00:00Z"),
              existingBranches: new Set(["feat/T-1-old"]),
              prByBranch: new Map([
                [
                  "feat/T-1-old",
                  {
                    headRefName: "feat/T-1-old",
                    baseRefName: "main",
                    state: "merged",
                    draft: false,
                    number: 42,
                    url: "https://github.com/acme/app/pull/42",
                    title: "Old branch",
                    mergedAt: null,
                    checks: "passing"
                  }
                ]
              ])
            })
        })
      ),
      Layer.provide(
        makeFakeTicketIndex(docs.documents, {
          clearBranchStale: (_project, ids) =>
            Effect.sync(() => {
              clearedBranches.push(...ids)
            }),
          list: () =>
            Effect.succeed([
              {
                ...entryFromDocument(indexedTicket),
                branchDeletedAt: indexedTicket.updatedAt,
                checks: null,
                checksHeadSha: null,
                checksUpdatedAt: null
              }
            ])
        })
      ),
      Layer.provide(FakeDb),
      Layer.provide(
        Layer.mergeAll(
          pullRequestSnapshotsTestLayer(),
          gitSyncScheduleTestLayer(),
          gitTicketScheduleTestLayer(),
          installationLimitsTestLayer()
        )
      ),
      Layer.provide(FinishedStatuses.baseline),
      Layer.provideMerge(testInfra())
    )

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()

      expect(docs.documents.get("T-1")).toMatchObject({
        branch: "feat/T-1-current",
        pr: null,
        prState: null,
        status: ticketStatus("todo")
      })
      expect(result.states["T-1"]).toEqual({
        tag: "branch_pending",
        name: "feat/T-1-current",
        baseBranch: "main"
      })
      expect(result.transitioned).toEqual([])
      expect(clearedBranches).toEqual([])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates follows merge bases until they reach the default branch",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        pr: 5,
        prState: "merged",
        prBase: "release"
      })
    )
    const merges = new Map(
      (
        [
          ["feat/T-1", "release", 5, "2026-05-01T09:00:00Z"],
          ["release", "staging", 6, "2026-05-01T10:00:00Z"],
          ["staging", "b3", 7, "2026-05-01T11:00:00Z"],
          ["b3", "b4", 8, "2026-05-01T12:00:00Z"],
          ["b4", "b5", 9, "2026-05-01T13:00:00Z"],
          ["b5", "b6", 10, "2026-05-01T14:00:00Z"],
          ["b6", "b7", 11, "2026-05-01T15:00:00Z"],
          ["b7", "main", 12, "2026-05-01T16:00:00Z"]
        ] satisfies ReadonlyArray<readonly [string, string, number, string]>
      ).map(([head, base, number, mergedAt]) => [
        head,
        {
          headRefName: head,
          baseRefName: base,
          state: "merged" as const,
          draft: false,
          number: number,
          url: `https://github.com/acme/app/pull/${number}`,
          title: head,
          mergedAt: DateTime.toDate(DateTime.makeUnsafe(mergedAt)),
          checks: "passing" as const
        }
      ])
    )
    const fetchedBranches: Array<ReadonlyArray<string>> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (
          _installation,
          _owner,
          _name,
          branches
        ) => {
          if (branches.length > 0) fetchedBranches.push([...branches])
          return Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            existingBranches: new Set(branches),
            prByBranch: new Map(
              branches.flatMap((branch) => {
                const pr = merges.get(branch)
                return pr === undefined ? [] : [[branch, pr] as const]
              })
            )
          })
        }
      })
    })

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()

      expect(fetchedBranches).toEqual([
        ["feat/T-1", "release"],
        ["staging"],
        ["b3"],
        ["b4"],
        ["b5"],
        ["b6"],
        ["b7"]
      ])
      expect(docs.documents.get("T-1")).toMatchObject({
        pr: 5,
        prState: "merged",
        lastTransitionedPr: 5
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("listGitStates serves the pull request a sync stored", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1-search",
      pr: 42,
      prState: "open"
    })
  )
  let fetches = 0
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: (
        _installation,
        _owner,
        _repo,
        branches
      ) =>
        Effect.sync(() => {
          if (branches.length > 0) fetches += 1
          return {
            defaultBranch: "main",
            openPullRequestText: new Map(),
            mergedPrsByBranch: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(["feat/T-1-search"]),
            prByBranch: new Map([
              [
                "feat/T-1-search",
                {
                  headRefName: "feat/T-1-search",
                  baseRefName: "main",
                  state: "open",
                  draft: false,
                  number: 42,
                  url: "https://github.com/acme/app/pull/42",
                  title: "Add search",
                  mergedAt: null,
                  checks: "passing"
                }
              ]
            ])
          }
        })
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    const before = yield* git.getGitState(undefined, { sync: false })
    expect(before.states["T-1"]).toMatchObject({ tag: "pr_pending" })
    yield* git.syncGitStates()
    const after = yield* git.getGitState(undefined, { sync: false })
    expect(after.states["T-1"]).toMatchObject({
      tag: "pr_open",
      title: "Add search",
      checks: "passing"
    })
    expect(fetches).toBe(1)
  }).pipe(Effect.provide(layer))
})

it.effect(
  "listGitStates leaves out tickets without a branch, a single read keeps them",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", { branch: "feat/T-1-search" })
    )
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents)
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const listed = yield* git.listGitStates()
      expect(Object.keys(listed.states)).toEqual(["T-1"])
      const single = yield* git.getGitState("T-2", { sync: false })
      expect(single.states["T-2"]).toMatchObject({ tag: "no_branch" })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("syncGitStates leaves landed tickets to storage", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1-done",
      pr: 7,
      prState: "merged",
      lastTransitionedPr: 7
    })
  )
  docs.documents.set(
    "T-2",
    makeTicketDocument("T-2", { branch: "feat/T-2-wip" })
  )
  const requested: Array<ReadonlyArray<string>> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: (
        _installation,
        _owner,
        _name,
        branches
      ) =>
        Effect.sync(() => {
          if (branches.length > 0) requested.push(branches)
          return {
            defaultBranch: "main",
            openPullRequestText: new Map(),
            mergedPrsByBranch: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(["feat/T-1-done", "feat/T-2-wip"]),
            prByBranch: new Map([
              [
                "feat/T-1-done",
                {
                  headRefName: "feat/T-1-done",
                  baseRefName: "main",
                  state: "merged",
                  draft: false,
                  number: 7,
                  url: "https://github.com/acme/app/pull/7",
                  title: "Done work",
                  mergedAt: isoDate("2026-03-30T00:00:00Z"),
                  checks: "passing"
                }
              ]
            ])
          }
        })
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.syncGitStates()
    const second = yield* git.syncGitStates()
    expect(requested[0]).toContain("feat/T-1-done")
    expect(requested[1]).toEqual(["feat/T-2-wip"])
    expect(second.states["T-1"]).toMatchObject({
      tag: "pr_merged",
      title: "Done work"
    })
  }).pipe(Effect.provide(layer))
})

it.effect(
  "syncGitStates refetches a landed ticket whose stored pull request is still open",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1-done",
        pr: 7,
        prState: "merged",
        lastTransitionedPr: 7
      })
    )
    const requested: Array<ReadonlyArray<string>> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      pullRequestSnapshots: pullRequestSnapshotsTestLayer([
        {
          repositoryId: githubIntegration.repoId,
          number: 7,
          branch: "feat/T-1-done",
          base: "main",
          state: "open",
          draft: false,
          title: "Done work",
          mergedAt: null,
          checks: null,
          observedAt: isoDate("2026-04-01T00:00:00Z")
        }
      ]),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (
          _installation,
          _owner,
          _name,
          branches
        ) =>
          Effect.sync(() => {
            if (branches.length > 0) requested.push(branches)
            return {
              defaultBranch: "main",
              openPullRequestText: new Map(),
              mergedPrsByBranch: new Map(),
              fetchedAt: isoDate("2026-04-01T00:01:00Z"),
              existingBranches: new Set<string>(),
              prByBranch: new Map()
            }
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()
      expect(requested[0]).toContain("feat/T-1-done")
    }).pipe(Effect.provide(layer))
  }
)

it.effect("syncGitStates checks back soon after linking a pull request", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  const checks: Array<GitTicketSchedule.TicketCheck> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          mergedPrsByBranch: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(["feat/T-1-external"]),
          prByBranch: new Map([
            [
              "feat/T-1-external",
              {
                headRefName: "feat/T-1-external",
                baseRefName: "main",
                state: "open",
                draft: false,
                number: 42,
                url: "https://github.com/acme/app/pull/42",
                title: "External change",
                mergedAt: null,
                checks: "passing"
              }
            ]
          ])
        })
    }),
    gitTicketSchedule: gitTicketScheduleTestLayer([], checks)
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.syncGitStates()
    expect(checks).toEqual([
      {
        ticketId: "T-1",
        load: "open_pull_request",
        changed: true,
        failed: false,
        retryAt: null
      }
    ])
  }).pipe(Effect.provide(layer))
})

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
    const git = yield* TicketGit.TicketGit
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

it.effect("syncGitStates links an external branch and its existing PR", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  const queries: Array<string | undefined> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          mergedPrsByBranch: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(["feat/T-1-external"]),
          prByBranch: new Map([
            [
              "feat/T-1-external",
              {
                headRefName: "feat/T-1-external",
                baseRefName: "main",
                state: "open",
                draft: false,
                number: 42,
                url: "https://github.com/acme/app/pull/42",
                title: "External change",
                mergedAt: null,
                checks: "passing"
              }
            ]
          ])
        }),
      discoverInstallationProjectStates: (_i, _o, _r, query) => {
        queries.push(query)
        return Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          mergedPrsByBranch: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(["feat/T-1-external"]),
          prByBranch: new Map([
            [
              "feat/T-1-external",
              {
                headRefName: "feat/T-1-external",
                baseRefName: "main",
                state: "open",
                draft: false,
                number: 42,
                url: "https://github.com/acme/app/pull/42",
                title: "External change",
                mergedAt: null,
                checks: "passing"
              }
            ]
          ])
        })
      }
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    const result = yield* git.syncGitStates()
    expect(queries).toEqual(["T-"])
    expect(result.changedTicketIds).toEqual(["T-1"])
    expect(docs.documents.get("T-1")).toMatchObject({
      branch: "feat/T-1-external",
      pr: 42,
      prState: "open"
    })
    expect(result.states["T-1"]).toMatchObject({ tag: "pr_open", number: 42 })
    yield* git.syncGitStates()
    expect(queries).toEqual(["T-", "T-"])
  }).pipe(Effect.provide(layer))
})

it.effect(
  "syncGitStates links a branch named only in its open PR's title and applies the PR rule",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            existingBranches: new Set(["fix-login"]),
            prByBranch: new Map([
              [
                "fix-login",
                {
                  headRefName: "fix-login",
                  baseRefName: "main",
                  state: "open",
                  draft: false,
                  number: 42,
                  url: "https://github.com/acme/app/pull/42",
                  title: "T-1: fix login",
                  mergedAt: null,
                  checks: "passing"
                }
              ]
            ]),
            openPullRequestText: new Map([
              ["fix-login", { title: "T-1: fix login", body: "" }]
            ])
          })
      }),
      gitAutomation: {
        ...DEFAULT_GIT_AUTOMATION_CONFIG,
        rules: {
          ...DEFAULT_GIT_AUTOMATION_CONFIG.rules,
          pr_opened: ticketStatus("in_progress")
        }
      }
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(result.changedTicketIds).toEqual(["T-1"])
      expect(docs.documents.get("T-1")).toMatchObject({
        branch: "fix-login",
        pr: 42,
        prState: "open",
        status: "in_progress"
      })
    }).pipe(Effect.provide(layer))
  }
)

const mergedPullRequest = (
  baseRefName: string,
  stackBaseRefName: string | null = null
) => ({
  headRefName: "feat/T-1",
  baseRefName,
  stackBaseRefName,
  state: "merged" as const,
  draft: false,
  number: 42,
  url: "https://github.com/acme/app/pull/42",
  title: "Merged",
  mergedAt: null,
  checks: "passing" as const
})

const mergedSnapshotLayer = (
  docs: ReturnType<typeof makeFakeTicketDocs>,
  baseRefName: string,
  stackBaseRefName: string | null = null
) =>
  makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () =>
        Effect.succeed({ ...githubIntegration, defaultBaseBranch: "release" })
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          mergedPrsByBranch: new Map(),
          existingBranches: new Set(["feat/T-1"]),
          prByBranch: new Map([
            ["feat/T-1", mergedPullRequest(baseRefName, stackBaseRefName)]
          ])
        })
    })
  })

it.effect(
  "syncGitStates moves a merged ticket once and leaves a manual move back alone",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    return Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      const git = yield* TicketGit.TicketGit
      const first = yield* git.syncGitStates()
      expect(docs.documents.get("T-1")).toMatchObject({
        status: ticketStatus("done"),
        prState: "merged",
        lastTransitionedPr: 42
      })
      expect(first.transitioned).toEqual([
        {
          ticketId: "T-1",
          fromStatus: ticketStatus("todo"),
          toStatus: ticketStatus("done"),
          prNumber: 42
        }
      ])

      yield* tickets.update("T-1", { status: ticketStatus("in_progress") })
      const second = yield* git.syncGitStates()
      expect(docs.documents.get("T-1")?.status).toBe(
        ticketStatus("in_progress")
      )
      expect(second.transitioned).toEqual([])
    }).pipe(Effect.provide(mergedSnapshotLayer(docs, "release")))
  }
)

it.effect(
  "syncGitStates records a merge into another branch without moving the ticket",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(docs.documents.get("T-1")).toMatchObject({
        status: ticketStatus("todo"),
        prState: "merged"
      })
      expect(result.transitioned).toEqual([])
    }).pipe(Effect.provide(mergedSnapshotLayer(docs, "feat/stack-base")))
  }
)

it.effect(
  "syncGitStates moves a ticket already recorded as merged once GitHub's stack shows where it landed",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        status: ticketStatus("in_progress"),
        branch: "feat/T-1",
        pr: 42,
        prState: "merged",
        prBase: "feat/stack-base"
      })
    )
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()
      expect(docs.documents.get("T-1")).toMatchObject({
        status: ticketStatus("done"),
        lastTransitionedPr: 42
      })
    }).pipe(
      Effect.provide(mergedSnapshotLayer(docs, "feat/stack-base", "release"))
    )
  }
)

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
    const git = yield* TicketGit.TicketGit
    yield* git.attachBranch("T-1", { name: "feat/T-1" })
    expect(docs.documents.get("T-1")).toMatchObject({
      branch: "feat/T-1",
      status: ticketStatus("in_progress")
    })
  }).pipe(Effect.provide(layer))
})

it.effect(
  "explicit unlink survives edits and refresh until manual attachment",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        branchExistsInstallation: () => Effect.succeed(true),
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            mergedPrsByBranch: new Map(),
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(["feat/T-1"]),
            prByBranch: new Map()
          })
      })
    })
    return Effect.gen(function* () {
      const tickets = yield* TicketCommands.TicketCommands
      const git = yield* TicketGit.TicketGit
      yield* git.clearBranch("T-1")
      yield* tickets.update("T-1", { title: "Renamed" })
      const result = yield* git.syncGitStates()
      expect(docs.documents.get("T-1")).toMatchObject({
        branch: null,
        branchAutoLinkDisabled: true,
        ignoredBranches: ["feat/T-1"],
        title: "Renamed"
      })
      expect(result.states["T-1"]).toEqual({
        tag: "no_branch",
        baseBranch: "main"
      })
      yield* git.attachBranch("T-1", {
        name: "feat/T-1"
      })
      expect(docs.documents.get("T-1")).toMatchObject({
        branch: "feat/T-1",
        branchAutoLinkDisabled: false
      })
      expect(docs.documents.get("T-1")?.ignoredBranches ?? []).toEqual([])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "automatic linking does not overwrite a manual link made during discovery",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            existingBranches: new Set(["feat/T-1", "manual-branch"]),
            prByBranch: new Map()
          }),
        discoverInstallationProjectStates: () =>
          Effect.sync(() => {
            docs.documents.set(
              "T-1",
              makeTicketDocument("T-1", { branch: "manual-branch" })
            )
            return {
              defaultBranch: "main",
              openPullRequestText: new Map(),
              fetchedAt: isoDate("2026-04-01T00:00:00Z"),
              mergedPrsByBranch: new Map(),
              existingBranches: new Set(["feat/T-1"]),
              prByBranch: new Map()
            }
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(docs.documents.get("T-1")?.branch).toBe("manual-branch")
      expect(result.states["T-1"]).toEqual({
        tag: "branch_no_pr",
        name: "manual-branch",
        baseBranch: "main"
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("reserved repository branches require manual attachment", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents, {
      isRepositoryBranchAttached: (repoId, branch, stackedOnly) => {
        expect(repoId).toBe("repo-1")
        expect(branch).toBe("feat/T-1")
        return Effect.succeed(!stackedOnly)
      }
    }),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          mergedPrsByBranch: new Map(),
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(["feat/T-1"]),
          prByBranch: new Map()
        }),
      branchExistsInstallation: () => Effect.succeed(true)
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    const result = yield* git.syncGitStates()
    expect(result.states["T-1"].tag).toBe("no_branch")
    expect(result.changedTicketIds).toEqual([])
    expect(docs.documents.get("T-1")?.branch).toBeNull()
    yield* git.attachBranch("T-1", {
      name: "feat/T-1"
    })
    expect(docs.documents.get("T-1")?.branch).toBe("feat/T-1")
  }).pipe(Effect.provide(layer))
})

it.effect(
  "concurrent projects cannot automatically claim the same branch",
  () =>
    Effect.gen(function* () {
      const scansReady = yield* Deferred.make<void>()
      const checkStarted = yield* Deferred.make<void>()
      const releaseCheck = yield* Deferred.make<void>()
      const documents = new Map([
        ["a", makeTicketDocument("T-1")],
        ["b", makeTicketDocument("T-1")]
      ])
      let scans = 0
      let checks = 0
      const docs = makeFakeTicketDocs([])
      const layer = makeTicketsLayer(
        "T",
        Layer.succeed(TicketDocs.TicketDocs, {
          ...docs.service,
          read: (_org, slug) => Effect.succeed(documents.get(slug)!),
          update: (_org, slug, _id, transform, onPersist) =>
            Effect.gen(function* () {
              const next = yield* transform(documents.get(slug)!)
              documents.set(slug, next)
              if (onPersist) yield* onPersist(next)
              return next
            }),
          write: (_org, slug, _id, document) =>
            Effect.sync(() => {
              documents.set(slug, document)
            })
        }),
        {
          projects: makeFakeProjects("T"),
          projectGithub: makeFakeProjectGithub({
            integration: () =>
              Effect.map(ProjectScope, ({ slug }) => ({
                ...githubIntegration,
                projectId: slug,
                projectSlug: slug
              }))
          }),
          ticketIndex: makeFakeTicketIndex(new Map(), {
            projectFor: (orgSlug, slug) =>
              Effect.succeed({
                orgSlug,
                organizationId: orgSlug,
                projectId: slug,
                slug
              }),
            list: (project) =>
              Effect.sync(() => [
                entryFromDocument(documents.get(project.slug)!)
              ]),
            isRepositoryBranchAttached: () =>
              Effect.gen(function* () {
                checks += 1
                const attached = [...documents.values()].some(
                  (doc) => doc.branch === "feat/T-1"
                )
                yield* Deferred.succeed(checkStarted, undefined)
                yield* Deferred.await(releaseCheck)
                return attached
              }),
            upsertTicket: () => Effect.void
          }),
          github: makeFakeGitHub({
            fetchInstallationProjectStates: () =>
              Effect.gen(function* () {
                scans += 1
                if (scans === 2) yield* Deferred.succeed(scansReady, undefined)
                yield* Deferred.await(scansReady)
                return {
                  defaultBranch: "main",
                  openPullRequestText: new Map(),
                  fetchedAt: isoDate("2026-04-01T00:00:00Z"),
                  mergedPrsByBranch: new Map(),
                  existingBranches: new Set(["feat/T-1"]),
                  prByBranch: new Map()
                }
              })
          })
        }
      )
      yield* Effect.gen(function* () {
        const git = yield* TicketGit.TicketGit
        const scans = yield* Effect.all(
          [
            git
              .syncGitStates()
              .pipe(Effect.provideService(ProjectScope, scopeIn("org-a", "a"))),
            git
              .syncGitStates()
              .pipe(Effect.provideService(ProjectScope, scopeIn("org-b", "b")))
          ],
          { concurrency: 2 }
        ).pipe(Effect.forkChild)
        yield* Deferred.await(checkStarted)
        yield* Effect.yieldNow
        expect(checks).toBe(1)
        yield* Deferred.succeed(releaseCheck, undefined)
        const results = yield* Fiber.join(scans)
        expect(checks).toBe(2)
        expect(
          [...documents.values()].filter((doc) => doc.branch === "feat/T-1")
        ).toHaveLength(1)
        expect(
          results.flatMap((result) => result.changedTicketIds ?? [])
        ).toEqual(["T-1"])
      }).pipe(Effect.provide(layer))
    })
)

it.effect("manual unlink waits for a webhook write and remains unlinked", () =>
  Effect.gen(function* () {
    const writeStarted = yield* Deferred.make<void>()
    const releaseWrite = yield* Deferred.make<void>()
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const coordinatedDocs: TicketDocs.TicketDocs["Service"] = {
      ...docs.service,
      update: (org, slug, id, transform, onPersist) =>
        docs.service.update(
          org,
          slug,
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
          onPersist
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
      const git = yield* TicketGit.TicketGit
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

it.effect(
  "rate-limited refresh keeps the persisted branch and exposes retry time",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.fail(new RateLimited({ resetAt: 1234 }))
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(result).toMatchObject({
        refreshStatus: "rate_limited",
        retryAt: 1234,
        changedTicketIds: [],
        transitioned: []
      })
      expect(result.states["T-1"]).toEqual({
        tag: "branch_pending",
        name: "feat/T-1",
        baseBranch: "main"
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "stale GitHub snapshots display known PRs without applying transitions or automatic links",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            mergedPrsByBranch: new Map(),
            refreshStatus: "stale",
            existingBranches: new Set(["feat/T-1", "feat/T-2"]),
            prByBranch: new Map([
              [
                "feat/T-1",
                {
                  headRefName: "feat/T-1",
                  baseRefName: "main",
                  state: "merged",
                  draft: false,
                  number: 42,
                  url: "https://github.com/acme/app/pull/42",
                  title: "Merged",
                  mergedAt: null,
                  checks: "passing"
                }
              ]
            ])
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(result).toMatchObject({
        refreshStatus: "stale",
        changedTicketIds: [],
        transitioned: []
      })
      expect(result.states["T-1"]).toMatchObject({
        tag: "pr_merged",
        number: 42
      })
      expect(docs.documents.get("T-1")).toMatchObject({
        status: ticketStatus("todo"),
        pr: null
      })
      expect(docs.documents.get("T-2")?.branch).toBeNull()
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "an older cached GitHub snapshot cannot undo a newer persisted merge",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        pr: 42,
        prState: "merged",
        lastTransitionedPr: 42,
        status: ticketStatus("done")
      })
    )
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.succeed({
            defaultBranch: "main",
            mergedPrsByBranch: new Map(),
            openPullRequestText: new Map(),
            fetchedAt: isoDate("2026-03-31T23:59:00Z"),
            existingBranches: new Set(["feat/T-1"]),
            prByBranch: new Map([
              [
                "feat/T-1",
                {
                  headRefName: "feat/T-1",
                  baseRefName: "main",
                  state: "open",
                  draft: false,
                  number: 42,
                  url: "https://github.com/acme/app/pull/42",
                  title: "Open",
                  mergedAt: null,
                  checks: "passing"
                }
              ]
            ])
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()
      expect(result.changedTicketIds).toEqual([])
      expect(result.states["T-1"]).toMatchObject({
        tag: "pr_merged",
        number: 42
      })
      expect(docs.documents.get("T-1")?.prState).toBe("merged")
    }).pipe(Effect.provide(layer))
  }
)

it.effect("createBranch writes markdown and upserts the ticket index", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", { branchAutoLinkDisabled: true })
  )
  const index = makeRecordingTicketIndex(docs.documents)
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
    ticketIndex: index.layer
  })

  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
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
    expect(index.calls).toEqual([
      {
        type: "upsert",
        ticketId: "T-1"
      }
    ])
  }).pipe(Effect.provide(layer))
})

it.effect(
  "clearBranch clears markdown and upserts the ticket index row",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const index = makeRecordingTicketIndex(docs.documents)
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: index.layer
    })

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const updated = yield* git.clearBranch("T-1")

      expect(updated.branch).toBeNull()
      expect(docs.documents.get("T-1")?.branch).toBeNull()
      expect(index.calls).toEqual([
        {
          type: "upsert",
          ticketId: "T-1"
        }
      ])
    }).pipe(Effect.provide(layer))
  }
)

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
            .update("org", "p", "T-1", (document) =>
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
      const git = yield* TicketGit.TicketGit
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
  "syncGitStates fires the branch deleted rule once for a branch gone from GitHub",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        status: ticketStatus("in_review"),
        updatedAt: DateTime.toDate(DateTime.makeUnsafe("2026-05-01T00:00:00Z"))
      })
    )
    const stale = new Set<string>()
    const diskFull = new Markdown.MarkdownError({
      message: "disk full",
      cause: null
    })
    let failMove = true
    const failingDocs: TicketDocs.TicketDocs["Service"] = {
      ...docs.service,
      update: (org, slug, id, transform, onPersist, activity) =>
        docs.service.update(
          org,
          slug,
          id,
          (current) =>
            transform(current).pipe(
              Effect.tap((next) => {
                if (next.status !== "todo" || !failMove) return Effect.void
                failMove = false
                return Effect.fail(diskFull)
              })
            ),
          onPersist,
          activity
        )
    }
    const layer = makeTicketsLayer(
      "T",
      Layer.succeed(TicketDocs.TicketDocs, failingDocs),
      {
        projects: makeFakeProjects("T"),
        projectGithub: makeFakeProjectGithub({
          integration: () => Effect.succeed(githubIntegration)
        }),
        ticketIndex: makeFakeTicketIndex(docs.documents, {
          list: () =>
            Effect.sync(() =>
              [...docs.documents.values()].map((document) => ({
                ...entryFromDocument(document),
                branchDeletedAt: stale.has(document.id)
                  ? DateTime.toDate(DateTime.makeUnsafe("2026-06-01T00:00:00Z"))
                  : null
              }))
            ),
          markBranchStale: (_projectId, _repository, branch) =>
            Effect.sync(() =>
              [...docs.documents.values()].flatMap((document) => {
                if (document.branch !== branch || stale.has(document.id)) {
                  return []
                }
                stale.add(document.id)
                return [document.id]
              })
            )
        }),
        github: makeFakeGitHub({
          fetchInstallationProjectStates: () =>
            Effect.succeed({
              defaultBranch: "main",
              openPullRequestText: new Map(),
              mergedPrsByBranch: new Map(),
              existingBranches: new Set(),
              prByBranch: new Map([
                ["feat/T-1", { ...mergedPullRequest("main"), state: "open" }]
              ]),
              fetchedAt: DateTime.toDate(
                DateTime.makeUnsafe("2026-06-01T00:00:00Z")
              )
            })
        }),
        gitAutomation: {
          ...DEFAULT_GIT_AUTOMATION_CONFIG,
          rules: {
            ...DEFAULT_GIT_AUTOMATION_CONFIG.rules,
            branch_deleted: ticketStatus("todo")
          },
          forwardOnly: false
        }
      }
    )
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      expect(yield* Effect.flip(git.syncGitStates())).toEqual(diskFull)
      expect(stale.size).toBe(0)
      const first = yield* git.syncGitStates()
      expect(first.changedTicketIds).toEqual(["T-1"])
      expect(docs.documents.get("T-1")?.status).toBe(ticketStatus("todo"))

      const moved = docs.documents.get("T-1")
      if (moved) {
        docs.documents.set("T-1", {
          ...moved,
          status: ticketStatus("in_progress")
        })
      }
      yield* git.syncGitStates()
      expect(docs.documents.get("T-1")?.status).toBe(
        ticketStatus("in_progress")
      )
    }).pipe(Effect.provide(layer))
  }
)

const stackLayer = (
  docs: ReturnType<typeof makeFakeTicketDocs>,
  github: Partial<GitHub.GitHub["Service"]> = {}
) =>
  makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      branchExistsInstallation: (_installation, _owner, _repo, branch) =>
        Effect.succeed(branch !== "missing"),
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          mergedPrsByBranch: new Map(),
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(),
          prByBranch: new Map()
        }),
      ...github
    })
  })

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
      const git = yield* TicketGit.TicketGit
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
    const git = yield* TicketGit.TicketGit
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
    const git = yield* TicketGit.TicketGit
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
    const git = yield* TicketGit.TicketGit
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
    const git = yield* TicketGit.TicketGit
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
      new BranchNotFound({ name: "missing" }),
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
      const git = yield* TicketGit.TicketGit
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
    const git = yield* TicketGit.TicketGit
    yield* git.clearBranch("T-1")

    const cleared = docs.documents.get("T-1")
    expect(cleared?.branch).toBeNull()
    expect(cleared?.stack).toEqual([])
    expect(cleared).not.toHaveProperty("prBase")
  }).pipe(Effect.provide(stackLayer(docs)))
})

it.effect(
  "syncGitStates stacks a discovered pull request and follows stacked ones",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        pr: 41,
        prState: "open",
        prBase: "main",
        stack: [{ branch: "feat/T-1-api", base: "feat/T-1" }]
      })
    )
    const requested: Array<ReadonlyArray<string>> = []
    const pr = (
      headRefName: string,
      baseRefName: string,
      number: number,
      state: "open" | "merged" = "open"
    ) =>
      [
        headRefName,
        {
          headRefName,
          baseRefName,
          state,
          draft: false,
          number,
          url: `https://github.com/acme/app/pull/${number}`,
          title: headRefName,
          mergedAt: null,
          checks: "passing" as const
        }
      ] as const
    const layer = stackLayer(docs, {
      fetchInstallationProjectStates: (_i, _o, _r, branches) => {
        if (branches.length > 0) requested.push(branches)
        return Effect.succeed({
          defaultBranch: "main",
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          mergedPrsByBranch: new Map(),
          existingBranches: new Set([
            "feat/T-1",
            "feat/T-1-api",
            "checkout-ui"
          ]),
          prByBranch: new Map([
            pr("feat/T-1", "main", 41),
            pr("feat/T-1-api", "feat/T-1", 42, "merged"),
            pr("checkout-ui", "feat/T-1-api", 43)
          ]),
          openPullRequestText: new Map([
            ["checkout-ui", { title: "T-1: checkout UI", body: "" }]
          ])
        })
      }
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()

      expect(requested).toEqual([["feat/T-1", "feat/T-1-api", "checkout-ui"]])
      expect(result.changedTicketIds).toEqual(["T-1"])
      expect(
        result.stacks?.["T-1"]?.map((layer) => [
          layer.branch,
          layer.depth,
          layer.pr?.state
        ])
      ).toEqual([
        ["feat/T-1-api", 1, "merged"],
        ["checkout-ui", 2, "open"]
      ])
      expect(docs.documents.get("T-1")?.stack).toEqual([
        { branch: "feat/T-1-api", base: "feat/T-1", pr: 42, prState: "merged" },
        { branch: "checkout-ui", base: "feat/T-1-api", pr: 43, prState: "open" }
      ])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates discovers stack branches even when the owning PR is merged",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "feat/T-1",
        pr: 41,
        prState: "merged",
        lastTransitionedPr: 41
      })
    )
    const queries: Array<string | undefined> = []
    const layer = stackLayer(docs, {
      fetchInstallationProjectStates: () =>
        Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          mergedPrsByBranch: new Map(),
          existingBranches: new Set(),
          prByBranch: new Map()
        }),
      discoverInstallationProjectStates: (_i, _o, _r, query) => {
        queries.push(query)
        return Effect.succeed({
          defaultBranch: "main",
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          mergedPrsByBranch: new Map(),
          existingBranches: new Set(),
          prByBranch: new Map()
        })
      }
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()
      expect(queries).toEqual(["T-"])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates lands a merge once the branch it went into reaches the default branch",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-1",
      makeTicketDocument("T-1", {
        branch: "api",
        pr: 41,
        prState: "merged",
        prBase: "feat/base",
        lastTransitionedPr: null
      })
    )
    const requested: Array<ReadonlyArray<string>> = []
    const merged = (
      headRefName: string,
      baseRefName: string,
      number: number,
      mergedAt: string
    ) =>
      [
        headRefName,
        {
          headRefName,
          baseRefName,
          state: "merged" as const,
          draft: false,
          number,
          url: `https://github.com/acme/app/pull/${number}`,
          title: headRefName,
          mergedAt: DateTime.toDate(DateTime.makeUnsafe(mergedAt)),
          checks: "passing" as const
        }
      ] as const
    const layer = stackLayer(docs, {
      fetchInstallationProjectStates: (_i, _o, _r, branches) => {
        if (branches.length > 0) requested.push(branches)
        return Effect.succeed({
          defaultBranch: "main",
          mergedPrsByBranch: new Map(),
          openPullRequestText: new Map(),
          fetchedAt: isoDate("2026-04-01T00:00:00Z"),
          existingBranches: new Set(["api"]),
          prByBranch: new Map([
            merged("api", "feat/base", 41, "2026-05-01T09:00:00Z"),
            merged("feat/base", "main", 50, "2026-05-01T10:00:00Z")
          ])
        })
      }
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()

      expect(requested).toEqual([["api", "feat/base"]])
      expect(docs.documents.get("T-1")).toMatchObject({
        lastTransitionedPr: 41,
        status: ticketStatus("done")
      })
    }).pipe(Effect.provide(layer))
  }
)

const twoRepositories = makeFakeProjectGithub({
  integrations: () =>
    Effect.succeed([githubIntegration, secondGithubIntegration])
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
    const git = yield* TicketGit.TicketGit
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
      const git = yield* TicketGit.TicketGit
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
      const git = yield* TicketGit.TicketGit
      yield* git.createBranch("T-1", { name: "feat/T-1-api", repoId: "repo-2" })

      expect(docs.documents.get("T-1")).toMatchObject({
        repo: "repo-2",
        branch: "feat/T-1-api"
      })
      expect(docs.documents.get("T-1")?.stack ?? []).toEqual([])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates reads each ticket's state from its own repository",
  () => {
    const docs = makeFakeTicketDocs(["T-4"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/one" }))
    docs.documents.set(
      "T-2",
      makeTicketDocument("T-2", { branch: "feat/two", repo: "repo-2" })
    )
    const orphan = makeTicketDocument("T-3", {
      branch: "feat/three",
      repo: "repo-gone",
      pr: 7,
      prState: "open"
    })
    docs.documents.set("T-3", orphan)
    const fetched: Array<readonly [string, ReadonlyArray<string>]> = []
    const stale: Array<string> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: twoRepositories,
      ticketIndex: makeFakeTicketIndex(docs.documents, {
        markBranchStale: (_projectId, repository, branch) =>
          Effect.sync(() => {
            stale.push(`${repository.repoId}:${branch}`)
            return []
          })
      }),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (
          _installation,
          _owner,
          repo,
          branches
        ) => {
          if (branches.length > 0) fetched.push([repo, [...branches]])
          return Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            mergedPrsByBranch: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(
              repo === "api" ? ["feat/two"] : ["feat/one"]
            ),
            prByBranch: new Map(
              repo === "api"
                ? [
                    [
                      "feat/two",
                      {
                        headRefName: "feat/two",
                        baseRefName: "main",
                        state: "open" as const,
                        draft: false,
                        number: 42,
                        url: "https://github.com/acme/api/pull/42",
                        title: "Two",
                        mergedAt: null,
                        checks: "passing" as const
                      }
                    ]
                  ]
                : []
            )
          })
        }
      })
    })

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()

      expect(fetched).toEqual([
        ["app", ["feat/one"]],
        ["api", ["feat/two"]]
      ])
      expect(result.repoStatus).toBe("ok")
      expect(result.states["T-1"]).toMatchObject({
        tag: "branch_no_pr",
        name: "feat/one"
      })
      expect(result.states["T-2"]).toMatchObject({
        tag: "pr_open",
        number: 42,
        url: "https://github.com/acme/api/pull/42"
      })
      expect(docs.documents.get("T-2")).toMatchObject({
        repo: "repo-2",
        pr: 42,
        prState: "open"
      })
      expect(result.states["T-3"]).toMatchObject({
        tag: "pr_pending",
        branch: "feat/three",
        number: 7
      })
      expect(docs.documents.get("T-3")).toEqual(orphan)
      expect(stale).toEqual([])
      expect(result.states["T-4"]).toMatchObject({ tag: "no_branch" })
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "syncGitStates records the repository where it finds a ticket's branch",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: twoRepositories,
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (_installation, _owner, repo) =>
          Effect.succeed({
            defaultBranch: "main",
            openPullRequestText: new Map(),
            mergedPrsByBranch: new Map(),
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(
              repo === "api" ? ["feat/T-1-external"] : []
            ),
            prByBranch: new Map()
          })
      })
    })

    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.syncGitStates()

      expect(docs.documents.get("T-1")).toMatchObject({
        repo: "repo-2",
        branch: "feat/T-1-external"
      })
      expect(result.states["T-1"]).toMatchObject({
        tag: "branch_no_pr",
        name: "feat/T-1-external"
      })
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "branch discovery keeps ambiguous references to tickets in other repositories",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set(
      "T-2",
      makeTicketDocument("T-2", { branch: "feat/T-2", repo: "repo-1" })
    )
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: twoRepositories,
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (_installation, _owner, repo) =>
          Effect.succeed({
            defaultBranch: "main",
            fetchedAt: isoDate("2026-04-01T00:00:00Z"),
            existingBranches: new Set(
              repo === "api" ? ["checkout"] : ["feat/T-2"]
            ),
            openPullRequestText: new Map(
              repo === "api"
                ? [["checkout", { title: "T-1 T-2", body: "" }]]
                : []
            ),
            prByBranch: new Map(),
            mergedPrsByBranch: new Map()
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.syncGitStates()
      expect(docs.documents.get("T-1")?.branch).toBeNull()
      expect(docs.documents.get("T-2")?.repo).toBe("repo-1")
    }).pipe(Effect.provide(layer))
  }
)

const emptyStates = (overrides: Partial<GitHub.RawProjectStates> = {}) =>
  ({
    defaultBranch: "main",
    openPullRequestText: new Map(),
    mergedPrsByBranch: new Map(),
    fetchedAt: isoDate("2026-04-01T00:00:00Z"),
    existingBranches: new Set<string>(),
    prByBranch: new Map(),
    ...overrides
  }) satisfies GitHub.RawProjectStates

it.effect(
  "a refresh of one ticket fetches only that ticket's branches and skips discovery",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    docs.documents.set("T-2", makeTicketDocument("T-2", { branch: "feat/T-2" }))
    const requested: Array<ReadonlyArray<string>> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (_i, _o, _r, branches) =>
          Effect.sync(() => {
            requested.push(branches)
            return emptyStates({ existingBranches: new Set(branches) })
          }),
        discoverInstallationProjectStates: () =>
          Effect.die(new Error("a ticket refresh must not discover"))
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.getGitState("T-1", { sync: true })
      expect(requested).toEqual([["feat/T-1"]])
      expect(Object.keys(result.states)).toEqual(["T-1"])
      expect(result.states["T-1"]).toMatchObject({ tag: "branch_no_pr" })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("a refresh stops checking a ticket once its merge has landed", () => {
  const docs = makeFakeTicketDocs(["T-1", "T-2"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      pr: 7,
      prState: "open"
    })
  )
  docs.documents.set("T-2", makeTicketDocument("T-2", { branch: "feat/T-2" }))
  const checks: Array<GitTicketSchedule.TicketCheck> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    gitTicketSchedule: gitTicketScheduleTestLayer([], checks),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed(
          emptyStates({
            existingBranches: new Set(["feat/T-1", "feat/T-2"]),
            prByBranch: new Map([
              [
                "feat/T-1",
                {
                  headRefName: "feat/T-1",
                  baseRefName: "main",
                  state: "merged",
                  draft: false,
                  number: 7,
                  url: "https://github.com/acme/app/pull/7",
                  title: "Done",
                  mergedAt: isoDate("2026-03-31T00:00:00Z"),
                  checks: "passing"
                }
              ]
            ])
          })
        )
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.refreshDue(["T-1", "T-2"])
    expect(
      checks.map((check) => [check.ticketId, check.load, check.changed])
    ).toEqual([
      ["T-1", "settled", true],
      ["T-2", "branch", false]
    ])
  }).pipe(Effect.provide(layer))
})

it.effect(
  "discovery leaves linked branches to refresh and makes newly linked tickets due",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const known: Array<ReadonlySet<string>> = []
    const marked: Array<MarkedDue> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      gitTicketSchedule: gitTicketScheduleTestLayer(marked),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.die(new Error("discovery must not refresh")),
        discoverInstallationProjectStates: (_i, _o, _r, _query, branches) =>
          Effect.sync(() => {
            known.push(branches)
            return emptyStates({
              existingBranches: new Set(["feat/T-1", "feat/T-2-search"])
            })
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.discoverDue()
      expect(known).toEqual([new Set(["feat/T-1"])])
      expect(docs.documents.get("T-2")?.branch).toBe("feat/T-2-search")
      expect(marked).toEqual([
        {
          projectId: (yield* ProjectScope).projectId,
          ticketIds: ["T-2"],
          priority: SYNC_PRIORITY.webhook
        }
      ])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "refreshing a ticket without a branch keeps the project's repository status",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents)
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.getGitState("T-1", { sync: true })
      expect(result.repoStatus).toBe("ok")
      expect(result.states["T-1"]).toMatchObject({ tag: "no_branch" })
    }).pipe(Effect.provide(layer))
  }
)

it.effect("an archived ticket leaves the refresh schedule", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", {
      branch: "feat/T-1",
      archivedAt: isoDate("2026-03-31T00:00:00Z")
    })
  )
  const checks: Array<GitTicketSchedule.TicketCheck> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    gitTicketSchedule: gitTicketScheduleTestLayer([], checks),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: () =>
        Effect.succeed(emptyStates({ existingBranches: new Set(["feat/T-1"]) }))
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.refreshDue(["T-1"])
    expect(checks).toEqual([])
  }).pipe(Effect.provide(layer))
})

it.effect(
  "a refresh keeps checking a branch that came back after deletion",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const checks: Array<GitTicketSchedule.TicketCheck> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integration: () => Effect.succeed(githubIntegration)
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents, {
        list: () =>
          Effect.sync(() =>
            [...docs.documents.values()].map((document) => ({
              ...entryFromDocument(document),
              branchDeletedAt: isoDate("2026-03-01T00:00:00Z")
            }))
          )
      }),
      gitTicketSchedule: gitTicketScheduleTestLayer([], checks),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: () =>
          Effect.succeed(
            emptyStates({ existingBranches: new Set(["feat/T-1"]) })
          )
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.refreshDue(["T-1"])
      expect(checks.map((check) => [check.ticketId, check.load])).toEqual([
        ["T-1", "branch"]
      ])
    }).pipe(Effect.provide(layer))
  }
)

it.effect(
  "a background refresh postpones only the tickets of an installation at its reserve",
  () => {
    const docs = makeFakeTicketDocs(["T-1", "T-2"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/one" }))
    docs.documents.set(
      "T-2",
      makeTicketDocument("T-2", { branch: "feat/two", repo: "repo-2" })
    )
    const retryAt = isoDate("2026-04-01T13:00:00Z")
    const postponed: Array<Postponed> = []
    const checks: Array<GitTicketSchedule.TicketCheck> = []
    const fetched: Array<string> = []
    const layer = makeTicketsLayer("T", docs.layer, {
      projects: makeFakeProjects("T"),
      projectGithub: makeFakeProjectGithub({
        integrations: () =>
          Effect.succeed([
            githubIntegration,
            { ...secondGithubIntegration, installationId: "456" }
          ])
      }),
      ticketIndex: makeFakeTicketIndex(docs.documents),
      gitTicketSchedule: gitTicketScheduleTestLayer([], checks, postponed),
      installationLimits: installationLimitsTestLayer((installationIds) =>
        installationIds.includes("456")
          ? { allowed: false, retryAt }
          : { allowed: true, retryAt: null }
      ),
      github: makeFakeGitHub({
        fetchInstallationProjectStates: (_i, _o, repo, branches) =>
          Effect.sync(() => {
            fetched.push(repo)
            return emptyStates({ existingBranches: new Set(branches) })
          })
      })
    })
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.refreshDue(["T-1", "T-2"])
      expect(fetched).toEqual(["app"])
      expect(postponed.map((entry) => [entry.ticketIds, entry.until])).toEqual([
        [["T-2"], retryAt]
      ])
      expect(checks.map((check) => check.ticketId)).toEqual(["T-1"])
    }).pipe(Effect.provide(layer))
  }
)

it.effect("a ticket in a disconnected repository keeps being checked", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set(
    "T-1",
    makeTicketDocument("T-1", { branch: "feat/one", repo: "repo-gone" })
  )
  const checks: Array<GitTicketSchedule.TicketCheck> = []
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: twoRepositories,
    ticketIndex: makeFakeTicketIndex(docs.documents),
    gitTicketSchedule: gitTicketScheduleTestLayer([], checks)
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.refreshDue(["T-1"])
    expect(checks.map((check) => [check.ticketId, check.load])).toEqual([
      ["T-1", "branch"]
    ])
  }).pipe(Effect.provide(layer))
})

it.effect("a full sync reports a rate-limited discovery", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
  const layer = makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: (_i, _o, _r, branches) =>
        Effect.succeed(emptyStates({ existingBranches: new Set(branches) })),
      discoverInstallationProjectStates: () =>
        Effect.fail(new RateLimited({ resetAt: 4102444800 }))
    })
  })
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    const result = yield* git.syncGitStates()
    expect(result.refreshStatus).toBe("rate_limited")
    expect(result.retryAt).toBe(4102444800)
  }).pipe(Effect.provide(layer))
})

const userFallbackLayer = (
  docs: ReturnType<typeof makeFakeTicketDocs>,
  calls: Array<string>,
  options: Readonly<{
    installationLow: boolean
    installation?: "ok" | "rate_limited" | "rate_limited_snapshot"
    user?: "ok" | "not_connected"
  }>
) =>
  makeTicketsLayer("T", docs.layer, {
    projects: makeFakeProjects("T"),
    projectGithub: makeFakeProjectGithub({
      integration: () => Effect.succeed(githubIntegration)
    }),
    ticketIndex: makeFakeTicketIndex(docs.documents),
    installationLimits: installationLimitsTestLayer(
      options.installationLow
        ? { allowed: false, retryAt: isoDate("2026-04-01T13:00:00Z") }
        : { allowed: true, retryAt: null }
    ),
    github: makeFakeGitHub({
      fetchInstallationProjectStates: (_i, _o, _r, branches) =>
        Effect.suspend(() => {
          calls.push("installation")
          if (options.installation === "rate_limited") {
            return Effect.fail(new RateLimited({ resetAt: 4102444800 }))
          }
          return Effect.succeed(
            emptyStates({
              existingBranches: new Set(branches),
              ...(options.installation === "rate_limited_snapshot"
                ? { refreshStatus: "rate_limited", retryAt: 4102444800 }
                : null)
            })
          )
        }),
      fetchUserProjectStates: (_o, _r, branches, userId) =>
        Effect.suspend(() => {
          calls.push(`user:${userId}`)
          return options.user === "not_connected"
            ? Effect.fail(new GitHubTokenExpired())
            : Effect.succeed(
                emptyStates({ existingBranches: new Set(branches) })
              )
        })
    })
  })

it.effect(
  "a person's refresh uses their GitHub connection while the installation is low",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const calls: Array<string> = []
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.getGitState("T-1", { sync: true })
      expect(calls).toEqual([`user:${(yield* ProjectScope).userId}`])
      expect(result.states["T-1"]).toMatchObject({ tag: "branch_no_pr" })
    }).pipe(
      Effect.provide(userFallbackLayer(docs, calls, { installationLow: true }))
    )
  }
)

it.effect(
  "a person without a GitHub connection still refreshes through the installation",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const calls: Array<string> = []
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      yield* git.getGitState("T-1", { sync: true })
      expect(calls.at(-1)).toBe("installation")
    }).pipe(
      Effect.provide(
        userFallbackLayer(docs, calls, {
          installationLow: true,
          user: "not_connected"
        })
      )
    )
  }
)

it.effect(
  "a person's refresh falls back to their connection when the installation is rate-limited",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const calls: Array<string> = []
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.getGitState("T-1", { sync: true })
      expect(calls).toEqual([
        "installation",
        `user:${(yield* ProjectScope).userId}`
      ])
      expect(result.refreshStatus).toBe("fresh")
    }).pipe(
      Effect.provide(
        userFallbackLayer(docs, calls, {
          installationLow: false,
          installation: "rate_limited"
        })
      )
    )
  }
)

it.effect("background refreshes never use a person's connection", () => {
  const docs = makeFakeTicketDocs(["T-1"])
  docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
  const calls: Array<string> = []
  return Effect.gen(function* () {
    const git = yield* TicketGit.TicketGit
    yield* git.refreshDue(["T-1"])
    expect(calls).toEqual(["installation"])
  }).pipe(
    Effect.provide(
      userFallbackLayer(docs, calls, {
        installationLow: false,
        installation: "rate_limited"
      })
    )
  )
})

it.effect(
  "a person's refresh uses their connection when the installation only has a rate-limited snapshot",
  () => {
    const docs = makeFakeTicketDocs(["T-1"])
    docs.documents.set("T-1", makeTicketDocument("T-1", { branch: "feat/T-1" }))
    const calls: Array<string> = []
    return Effect.gen(function* () {
      const git = yield* TicketGit.TicketGit
      const result = yield* git.getGitState("T-1", { sync: true })
      expect(calls).toEqual([
        "installation",
        `user:${(yield* ProjectScope).userId}`
      ])
      expect(result.refreshStatus).toBe("fresh")
    }).pipe(
      Effect.provide(
        userFallbackLayer(docs, calls, {
          installationLow: false,
          installation: "rate_limited_snapshot"
        })
      )
    )
  }
)
