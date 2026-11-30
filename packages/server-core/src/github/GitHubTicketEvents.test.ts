import { PgClient } from "@effect/sql-pg"
import { it as plainIt, layer } from "@effect/vitest"
import { DbLive } from "@pp/db"
import { EMPTY_TICKET_RELATIONS } from "@pp/shared"
import { NotFound, type TicketBranchEntry } from "@pp/shared"
import type { GitHubPullRequestWebhookChange } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Tracer from "effect/Tracer"
import { describe, expect } from "vitest"

import { moveForDeletedBranch } from "../git/automationMoves"
import {
  DEFAULT_GIT_AUTOMATION_CONFIG,
  gitAutomationTestService
} from "../git/automationTesting"
import * as GitSyncSchedule from "../git/GitSyncSchedule"
import * as GitTicketSchedule from "../git/GitTicketSchedule"
import * as ProjectGitAutomation from "../git/ProjectGitAutomation"
import * as TicketBranchIndex from "../git/TicketBranchIndex"
import { makeTicketDocument, ticketId, ticketStatus } from "../tickets/testing"
import * as TicketDocs from "../tickets/TicketDocs"
import * as TicketDocumentLock from "../tickets/ticketDocumentLock"
import * as TicketIndex from "../tickets/TicketIndex"
import * as GitHubTicketEvents from "./GitHubTicketEvents"
import * as PullRequestSnapshots from "./PullRequestSnapshots"

const baseDocument = (overrides: Partial<TicketDocs.TicketDocument> = {}) =>
  makeTicketDocument("T-1", {
    status: ticketStatus("in_progress"),
    branch: "feat/T-1",
    ...overrides
  })

const baseMatch = (
  overrides: Partial<GitHubTicketEvents.PullRequestWebhookMatch> = {}
) =>
  ({
    orgSlug: "org",
    organizationId: "org-1",
    projectId: "project-1",
    slug: "p",
    ticketId: "T-1",
    branch: "feat/T-1",
    repoId: "456",
    isDefault: true,
    ...overrides
  }) satisfies GitHubTicketEvents.PullRequestWebhookMatch

const makeFakeDocs = (initial: ReadonlyArray<TicketDocs.TicketDocument>) => {
  const documents = new Map(initial.map((doc) => [doc.id as string, doc]))
  const writes: Array<{ id: string; document: TicketDocs.TicketDocument }> = []
  const reads: Array<string> = []
  const shape: TicketDocs.TicketDocs["Service"] = {
    listIds: () =>
      Effect.succeed([...documents.keys()].map((id) => ticketId(id))),
    read: (_org, _slug, id) => {
      reads.push(id)
      const doc = documents.get(id)
      return doc ? Effect.succeed(doc) : Effect.fail(new NotFound())
    },
    create: () => Effect.die(new Error("unexpected TicketDocs.create call")),
    write: (_org, _slug, id, document) =>
      Effect.sync(() => {
        documents.set(id, document)
        writes.push({ id, document })
      }),
    update: (_org, _slug, id, transform, onPersist) => {
      reads.push(id)
      const document = documents.get(id)
      if (!document) return Effect.fail(new NotFound())
      return transform(document).pipe(
        Effect.tap((next) =>
          next === document
            ? Effect.void
            : Effect.sync(() => {
                documents.set(id, next)
                writes.push({ id, document: next })
              })
        ),
        Effect.tap((next) => (onPersist ? onPersist(next) : Effect.void))
      )
    },
    remove: () => Effect.die(new Error("unexpected TicketDocs.remove call")),
    scanRaw: () => Effect.succeed([]),
    readRaw: () => Effect.die(new Error("unexpected TicketDocs.readRaw call"))
  }
  return { documents, writes, reads, shape }
}

type FakeIndexShape = TicketIndex.TicketIndex["Service"] &
  TicketBranchIndex.TicketBranchIndex["Service"]

const makeFakeIndex = (overrides: Partial<FakeIndexShape> = {}) => {
  const upserts: Array<{ projectId: string; ticketId: string }> = []
  const shape: FakeIndexShape = {
    projectsFor: () => Effect.succeed([]),
    assignedTo: () => Effect.succeed([]),
    touchedBy: () => Effect.succeed([]),
    countAssignedByStatus: () => Effect.succeed([]),
    assignedPerProject: () => Effect.succeed([]),
    projectFor: () =>
      Effect.die(new Error("unexpected TicketIndex.projectFor call")),
    list: () => Effect.succeed([]),
    gitEntries: () => Effect.succeed([]),
    archivedIds: () => Effect.succeed([]),
    titles: () => Effect.succeed([]),
    query: () => Effect.succeed([]),
    querySections: () => Effect.succeed(new Map()),
    sequence: () => Effect.succeed([]),
    orderKeyFor: () => Effect.succeed(null),
    topRank: () => Effect.succeed(null),
    rankGap: () => Effect.succeed(null),
    count: () => Effect.succeed({ total: 0, byStatus: {} }),
    listIds: () => Effect.succeed([]),
    sprintTickets: () => Effect.succeed([]),
    existingIds: () => Effect.succeed(new Set()),
    mentionableIds: () => Effect.succeed(new Set()),
    movedTo: () => Effect.succeed(null),
    reserveTicketNumber: () => Effect.succeed(1),
    projectKeys: () => Effect.succeed({ current: "", former: [] }),
    syncFormerKeys: () => Effect.succeed([]),
    tagUsageCounts: () => Effect.succeed({}),
    findTicketIdsByTag: () => Effect.succeed([]),
    findTicketIdsByStatus: () => Effect.succeed([]),
    findTicketsByBranch: () => Effect.succeed([]),
    findStackLayers: () => Effect.succeed([]),
    stacksFor: () => Effect.succeed(new Map()),
    findMergesAwaiting: () => Effect.succeed([]),
    isRepositoryBranchAttached: () => Effect.succeed(false),
    getBranchDeletedAt: () => Effect.succeed(null),
    upsertTicket: (project, document) =>
      Effect.sync(() => {
        upserts.push({ projectId: project.projectId, ticketId: document.id })
      }),
    markBranchStale: () => Effect.succeed([]),
    clearBranchStale: () => Effect.void,
    relationsOf: () => Effect.succeed(EMPTY_TICKET_RELATIONS),
    relationEdges: () => Effect.succeed([]),
    deleteTicket: () => Effect.void,
    ...overrides
  }
  return { upserts, shape }
}

const openChange: GitHubPullRequestWebhookChange = {
  installationId: "123",
  repositoryId: "456",
  branch: "feat/T-1",
  number: 80,
  title: "First",
  body: "",
  state: "open",
  draft: false,
  updatedAt: null,
  baseBranch: "main",
  defaultBranch: "main"
}

layer(TicketDocumentLock.layer)("pull request webhooks", (it) => {
  it.effect(
    "applyPullRequestWebhookToTicket writes markdown and upserts the index on opened",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const index = makeFakeIndex()

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          openChange,
          "delivery-1"
        )

        expect(docs.writes).toHaveLength(1)
        expect(docs.writes[0].document.pr).toBe(80)
        expect(docs.writes[0].document.prState).toBe("open")
        expect(docs.writes[0].document.status).toBe("in_progress")
        expect(index.upserts).toEqual([
          { projectId: "project-1", ticketId: "T-1" }
        ])
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket propagates index write failures",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const index = makeFakeIndex({
          getBranchDeletedAt: () => Effect.succeed(null),
          upsertTicket: () => Effect.die(new Error("index failed"))
        })

        const exit = yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          openChange,
          "delivery-1"
        ).pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        expect(docs.writes).toHaveLength(1)
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket serializes same-ticket deliveries",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const index = makeFakeIndex()
        let activeUpdates = 0
        let maxActiveUpdates = 0
        const serialDocs: TicketDocs.TicketDocs["Service"] = {
          ...docs.shape,
          update: (org, slug, id, transform, onPersist) =>
            Effect.gen(function* () {
              activeUpdates += 1
              maxActiveUpdates = Math.max(maxActiveUpdates, activeUpdates)
              yield* Effect.yieldNow
              return yield* docs.shape.update(
                org,
                slug,
                id,
                transform,
                onPersist
              )
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  activeUpdates -= 1
                })
              )
            )
        }

        yield* Effect.all(
          [
            GitHubTicketEvents.applyPullRequestWebhookToTicket(
              {
                ticketDocs: serialDocs,
                ticketIndex: index.shape,
                ticketBranchIndex: index.shape,
                ticketDocumentLock:
                  yield* TicketDocumentLock.TicketDocumentLock,
                gitAutomation: gitAutomationTestService()
              },
              baseMatch(),
              openChange,
              "delivery-1"
            ),
            GitHubTicketEvents.applyPullRequestWebhookToTicket(
              {
                ticketDocs: serialDocs,
                ticketIndex: index.shape,
                ticketBranchIndex: index.shape,
                ticketDocumentLock:
                  yield* TicketDocumentLock.TicketDocumentLock,
                gitAutomation: gitAutomationTestService()
              },
              baseMatch(),
              openChange,
              "delivery-2"
            )
          ],
          { concurrency: "unbounded" }
        )

        expect(maxActiveUpdates).toBe(1)
        expect(docs.writes).toHaveLength(1)
        expect(index.upserts).toHaveLength(1)
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket skips when ticket markdown branch no longer matches the index row",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([
          baseDocument({ branch: "feat/T-1-renamed" })
        ])
        const index = makeFakeIndex()

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch({ branch: "feat/T-1" }),
          openChange,
          "delivery-1"
        )

        expect(docs.writes).toEqual([])
        expect(index.upserts).toEqual([])
      })
  )

  it.effect(
    "ignores a stale webhook after a same-named branch moves to another repository",
    () =>
      Effect.gen(function* () {
        const original = baseDocument({ repo: "new-repo" })
        const docs = makeFakeDocs([original])
        const index = makeFakeIndex()
        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          openChange,
          "stale-repository"
        )
        expect(docs.documents.get("T-1")).toEqual(original)
        expect(docs.writes).toEqual([])
        expect(index.upserts).toEqual([])
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket skips when markdown is malformed",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([])
        const index = makeFakeIndex()
        const malformedDocs: TicketDocs.TicketDocs["Service"] = {
          ...docs.shape,
          read: () =>
            Effect.fail(
              new TicketDocs.MalformedTicketDocument({
                orgSlug: "org",
                slug: "p",
                ticketId: "T-1",
                path: "orgs/org/projects/p/tickets/T-1.md",
                reason: "invalid_frontmatter",
                cause: "boom"
              })
            )
        }

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: malformedDocs,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          openChange,
          "delivery-1"
        )

        expect(docs.writes).toEqual([])
        expect(index.upserts).toEqual([])
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket drops a webhook for an older PR number",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument({ pr: 81, prState: "open" })])
        const index = makeFakeIndex()

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          { ...openChange, number: 80 },
          "delivery-1"
        )

        expect(docs.writes).toEqual([])
        expect(index.upserts).toEqual([])
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket moves the ticket by the merge rule in the same write, once",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const index = makeFakeIndex()

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          { ...openChange, state: "merged" },
          "delivery-1"
        )

        expect(docs.writes).toHaveLength(1)
        expect(docs.writes[0].document).toMatchObject({
          status: "done",
          prState: "merged",
          lastTransitionedPr: 80
        })

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          { ...openChange, state: "merged" },
          "delivery-2"
        )

        expect(docs.writes).toHaveLength(1)
        expect(index.upserts).toHaveLength(1)
      })
  )

  it.effect(
    "applyPullRequestWebhookToTicket leaves the status alone for a merge into another branch",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const index = makeFakeIndex()

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          baseMatch(),
          { ...openChange, state: "merged", baseBranch: "feat/stack-base" },
          "delivery-1"
        )

        expect(docs.writes).toHaveLength(1)
        expect(docs.writes[0].document).toMatchObject({
          status: "in_progress",
          prState: "merged"
        })
      })
  )

  it.effect(
    "moveForDeletedBranch checks the current branch and repository",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([
          baseDocument(),
          baseDocument({ id: ticketId("T-2"), branch: "feat/T-2" }),
          baseDocument({ id: ticketId("T-4"), repo: "other-repo" })
        ])
        const deps = {
          ticketDocs: docs.shape,
          ticketIndex: makeFakeIndex().shape,
          ticketBranchIndex: makeFakeIndex().shape,
          ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
          gitAutomation: gitAutomationTestService({
            ...DEFAULT_GIT_AUTOMATION_CONFIG,
            rules: {
              ...DEFAULT_GIT_AUTOMATION_CONFIG.rules,
              branch_deleted: ticketStatus("blocked")
            }
          })
        }

        yield* Effect.forEach(
          [
            baseMatch(),
            baseMatch({ ticketId: "T-2" }),
            baseMatch({ ticketId: "T-3" }),
            baseMatch({ ticketId: "T-4" })
          ],
          (match) => moveForDeletedBranch(deps, match)
        )

        expect(docs.writes).toEqual([
          {
            id: "T-1",
            document: expect.objectContaining({ status: "blocked" })
          }
        ])
      })
  )

  it.effect("moveForDeletedBranch leaves tickets with a merged PR alone", () =>
    Effect.gen(function* () {
      const docs = makeFakeDocs([
        baseDocument({
          status: ticketStatus("done"),
          pr: 7,
          prState: "merged"
        })
      ])
      const deps = {
        ticketDocs: docs.shape,
        ticketIndex: makeFakeIndex().shape,
        ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
        gitAutomation: gitAutomationTestService({
          ...DEFAULT_GIT_AUTOMATION_CONFIG,
          rules: {
            ...DEFAULT_GIT_AUTOMATION_CONFIG.rules,
            branch_deleted: ticketStatus("cancelled")
          },
          forwardOnly: false
        })
      }

      yield* moveForDeletedBranch(deps, baseMatch())

      expect(docs.writes).toEqual([])
    })
  )

  const project = {
    orgSlug: "org",
    organizationId: "org-1",
    projectId: "project-1",
    slug: "p"
  }

  const linkPullRequest = (
    documents: ReadonlyArray<TicketDocs.TicketDocument>,
    change: Partial<GitHubPullRequestWebhookChange>,
    indexOverrides: Partial<FakeIndexShape> = {},
    isDefaultRepository = true
  ) =>
    Effect.gen(function* () {
      const docs = makeFakeDocs(documents)
      const index = makeFakeIndex({
        existingIds: (_project, ids) =>
          Effect.succeed(new Set(ids.filter((id) => docs.documents.has(id)))),
        ...indexOverrides
      })
      yield* GitHubTicketEvents.linkPullRequestWebhookToTicket(
        {
          ticketDocs: docs.shape,
          ticketIndex: index.shape,
          ticketBranchIndex: index.shape,
          ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
          gitAutomation: gitAutomationTestService()
        },
        project,
        { ...openChange, branch: "fix-login", title: "Fix login", ...change },
        "delivery-1",
        isDefaultRepository
      )
      return docs
    })

  const unlinked = (overrides: Partial<TicketDocs.TicketDocument> = {}) =>
    baseDocument({ branch: null, ...overrides })

  for (const { name, change } of [
    { name: "its branch name", change: { branch: "feat/T-1-login" } },
    { name: "its title", change: { title: "T-1: fix login" } },
    {
      name: "a closing keyword in its description",
      change: { body: "Login was broken.\n\nFixes T-1" }
    },
    {
      name: "its title when the branch names a key that isn't a ticket",
      change: { branch: "fix-utf-8", title: "[T-1] Handle UTF-8 names" }
    }
  ]) {
    it.effect(`links a pull request to the ticket named in ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest([unlinked()], change)

        expect(docs.writes).toEqual([
          {
            id: "T-1",
            document: expect.objectContaining({
              branch: change.branch ?? "fix-login",
              pr: 80,
              prState: "open",
              prDraft: false,
              status: "in_progress"
            })
          }
        ])
      })
    )
  }

  it.effect(
    "links a pull request on a branch named after a former key to the ticket under the current key",
    () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest(
          [unlinked({ id: ticketId("PP-12") })],
          { branch: "feat/T-12-x" },
          {
            projectKeys: () => Effect.succeed({ current: "PP", former: ["T"] })
          }
        )

        expect(docs.writes).toEqual([
          {
            id: "PP-12",
            document: expect.objectContaining({ branch: "feat/T-12-x", pr: 80 })
          }
        ])
      })
  )

  for (const { name, documents, change, indexOverrides } of [
    {
      name: "a closed pull request",
      documents: [unlinked()],
      change: { title: "T-1: fix login", state: "closed" as const }
    },
    {
      name: "a pull request from the default branch",
      documents: [unlinked()],
      change: { branch: "main", title: "T-1: fix login" }
    },
    {
      name: "a title naming two tickets",
      documents: [unlinked(), unlinked({ id: ticketId("T-2") })],
      change: { title: "T-1 and T-2: fix login" }
    },
    {
      name: "a description mentioning a ticket without a closing keyword",
      documents: [unlinked()],
      change: { body: "Related to T-1" }
    },
    {
      name: "a ticket the project doesn't have",
      documents: [unlinked()],
      change: { title: "T-9: fix login" }
    },
    {
      name: "a ticket that already has a branch",
      documents: [baseDocument({ branch: "feat/T-1-other" })],
      change: { title: "T-1: fix login" }
    },
    {
      name: "an archived ticket",
      documents: [
        unlinked({
          archivedAt: DateTime.toDate(
            DateTime.makeUnsafe("2026-05-02T00:00:00.000Z")
          )
        })
      ],
      change: { title: "T-1: fix login" }
    },
    {
      name: "a ticket whose branch was cleared by hand",
      documents: [unlinked({ branchAutoLinkDisabled: true })],
      change: { title: "T-1: fix login" }
    },
    {
      name: "a branch the ticket ignores",
      documents: [unlinked({ ignoredBranches: ["fix-login"] })],
      change: { title: "T-1: fix login" }
    },
    {
      name: "a branch another ticket in the repository has",
      documents: [unlinked()],
      change: { title: "T-1: fix login" },
      indexOverrides: {
        isRepositoryBranchAttached: () => Effect.succeed(true)
      }
    }
  ]) {
    it.effect(`doesn't link ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest(documents, change, indexOverrides)

        expect(docs.writes).toEqual([])
      })
    )
  }

  it.effect(
    "moves a ticket linked by a merged pull request by the merge rule",
    () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest([unlinked()], {
          title: "T-1: fix login",
          state: "merged"
        })

        expect(docs.writes.map(({ document }) => document)).toEqual([
          expect.objectContaining({
            branch: "fix-login",
            prState: "merged",
            lastTransitionedPr: 80,
            status: "done"
          })
        ])
      })
  )

  for (const { name, change } of [
    {
      name: "builds on the ticket's branch",
      change: {
        branch: "ui-work",
        baseBranch: "feat/T-1",
        title: "T-1: checkout UI"
      }
    },
    {
      name: "names the ticket in its branch",
      change: { branch: "feat/T-1-ui", baseBranch: "main" }
    },
    {
      name: "builds on a branch already stacked on the ticket",
      change: {
        branch: "polish",
        baseBranch: "feat/T-1-api",
        body: "Fixes T-1"
      }
    }
  ]) {
    it.effect(`stacks a pull request that ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest(
          [
            baseDocument({
              stack: [{ branch: "feat/T-1-api", base: "feat/T-1" }]
            })
          ],
          change
        )

        expect(docs.writes).toHaveLength(1)
        expect(docs.writes[0]?.document).toMatchObject({
          branch: "feat/T-1",
          pr: null
        })
        expect(docs.writes[0]?.document.stack?.at(-1)).toEqual({
          branch: change.branch,
          base: change.baseBranch,
          pr: 80,
          prState: "open"
        })
      })
    )
  }

  for (const { name, document, change } of [
    {
      name: "a pull request into the default branch named only in its title",
      document: baseDocument(),
      change: { branch: "ui-work", title: "T-1: checkout UI" }
    },
    {
      name: "an ignored branch",
      document: baseDocument({ ignoredBranches: ["feat/T-1-spike"] }),
      change: { branch: "feat/T-1-spike" }
    },
    {
      name: "a pull request on an archived ticket",
      document: baseDocument({
        archivedAt: DateTime.toDate(
          DateTime.makeUnsafe("2026-05-02T00:00:00.000Z")
        )
      }),
      change: { branch: "feat/T-1-ui" }
    }
  ]) {
    it.effect(`doesn't stack ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest([document], change)

        expect(docs.writes).toEqual([])
      })
    )
  }

  it.effect("records the repository of a newly linked pull request", () =>
    Effect.gen(function* () {
      const docs = yield* linkPullRequest([unlinked()], {
        branch: "feat/T-1-login",
        repositoryId: "repo-b"
      })

      expect(docs.writes[0]?.document).toMatchObject({
        repo: "repo-b",
        branch: "feat/T-1-login",
        pr: 80
      })
    })
  )

  for (const { name, document, isDefaultRepository } of [
    {
      name: "a ticket whose branch lives in another repository",
      document: baseDocument({ repo: "repo-a" }),
      isDefaultRepository: true
    },
    {
      name: "a ticket in the default repository when it comes from another one",
      document: baseDocument(),
      isDefaultRepository: false
    }
  ]) {
    it.effect(`doesn't stack a pull request onto ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* linkPullRequest(
          [document],
          { branch: "feat/T-1-ui", repositoryId: "repo-b" },
          {},
          isDefaultRepository
        )

        expect(docs.writes).toEqual([])
      })
    )
  }

  it.effect("stacks a pull request from the ticket's own repository", () =>
    Effect.gen(function* () {
      const docs = yield* linkPullRequest(
        [baseDocument({ repo: "repo-b" })],
        { branch: "feat/T-1-ui", repositoryId: "repo-b" },
        {},
        false
      )

      expect(docs.writes[0]?.document.stack?.at(-1)).toMatchObject({
        branch: "feat/T-1-ui",
        pr: 80
      })
    })
  )

  const stackedMatch = baseMatch({ branch: "feat/T-1-ui" })
  const stackedChange: GitHubPullRequestWebhookChange = {
    ...openChange,
    branch: "feat/T-1-ui",
    baseBranch: "feat/T-1",
    number: 81
  }
  const stackedTicket = (layer: TicketBranchEntry) =>
    baseDocument({ stack: [{ branch: "feat/T-1-docs" }, layer] })

  const applyToLayer = (
    document: TicketDocs.TicketDocument,
    change: GitHubPullRequestWebhookChange,
    match: GitHubTicketEvents.PullRequestWebhookMatch = stackedMatch
  ) =>
    Effect.gen(function* () {
      const docs = makeFakeDocs([document])
      yield* GitHubTicketEvents.applyPullRequestWebhookToLayer(
        {
          ticketDocs: docs.shape,
          ticketIndex: makeFakeIndex().shape,
          ticketBranchIndex: makeFakeIndex().shape,
          ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
          gitAutomation: gitAutomationTestService()
        },
        match,
        change,
        "delivery-1"
      )
      return docs
    })

  it.effect("updates a stacked branch to its pull request's state", () =>
    Effect.gen(function* () {
      const docs = yield* applyToLayer(
        stackedTicket({ branch: "feat/T-1-ui" }),
        { ...stackedChange, state: "merged" }
      )

      expect(docs.writes.map(({ document }) => document.stack)).toEqual([
        [
          { branch: "feat/T-1-docs" },
          {
            branch: "feat/T-1-ui",
            base: "feat/T-1",
            pr: 81,
            prState: "merged"
          }
        ]
      ])
      expect(docs.writes[0]?.document).toMatchObject({
        status: "in_progress",
        pr: null
      })
    })
  )

  for (const { name, document, change, match } of [
    {
      name: "a delivery for an older pull request",
      document: stackedTicket({
        branch: "feat/T-1-ui",
        pr: 82,
        prState: "open"
      }),
      change: stackedChange,
      match: stackedMatch
    },
    {
      name: "a reopen event after the merge was recorded",
      document: stackedTicket({
        branch: "feat/T-1-ui",
        base: "feat/T-1",
        pr: 81,
        prState: "merged"
      }),
      change: stackedChange,
      match: stackedMatch
    },
    {
      name: "the state it already has",
      document: stackedTicket({
        branch: "feat/T-1-ui",
        base: "feat/T-1",
        pr: 81,
        prState: "open"
      }),
      change: stackedChange,
      match: stackedMatch
    },
    {
      name: "a branch the ticket no longer stacks",
      document: baseDocument(),
      change: stackedChange,
      match: stackedMatch
    }
  ]) {
    it.effect(`leaves a stacked branch alone for ${name}`, () =>
      Effect.gen(function* () {
        const docs = yield* applyToLayer(document, change, match)

        expect(docs.writes).toEqual([])
      })
    )
  }

  it.effect(
    "records the target of the ticket's own pull request, including a retarget",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([baseDocument()])
        const deps = {
          ticketDocs: docs.shape,
          ticketIndex: makeFakeIndex().shape,
          ticketBranchIndex: makeFakeIndex().shape,
          ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
          gitAutomation: gitAutomationTestService()
        }

        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          deps,
          baseMatch(),
          { ...openChange, baseBranch: "feat/T-0" },
          "delivery-1"
        )
        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          deps,
          baseMatch(),
          openChange,
          "delivery-2"
        )
        yield* GitHubTicketEvents.applyPullRequestWebhookToTicket(
          deps,
          baseMatch(),
          openChange,
          "delivery-3"
        )

        expect(
          docs.writes.map(({ document }) => [document.pr, document.prBase])
        ).toEqual([
          [80, "feat/T-0"],
          [80, "main"]
        ])
      })
  )

  it.effect("stacked PR deliveries honor the ordering claim", () =>
    Effect.gen(function* () {
      const docs = makeFakeDocs([
        baseDocument({
          stack: [{ branch: "ui", base: "feat/T-1", pr: 81, prState: "open" }]
        })
      ])
      const index = makeFakeIndex()
      yield* GitHubTicketEvents.applyPullRequestWebhookToLayer(
        {
          ticketDocs: docs.shape,
          ticketIndex: index.shape,
          ticketBranchIndex: index.shape,
          ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
          gitAutomation: gitAutomationTestService(),
          claimPullRequest: () => Effect.succeed(false)
        },
        baseMatch({ branch: "ui" }),
        { ...openChange, branch: "ui", number: 81, state: "closed" },
        "old-delivery"
      )
      expect(docs.documents.get("T-1")?.stack).toEqual([
        { branch: "ui", base: "feat/T-1", pr: 81, prState: "open" }
      ])
      expect(docs.writes).toEqual([])
    })
  )

  it.effect(
    "landMergesInto lands merges waiting on a branch, up stacks and across tickets",
    () =>
      Effect.gen(function* () {
        const docs = makeFakeDocs([
          baseDocument({
            id: ticketId("T-2"),
            branch: "api",
            pr: 20,
            prState: "merged",
            prBase: "feat/base",
            stack: [
              { branch: "ui", base: "api", pr: 21, prState: "merged" },
              { branch: "docs", base: "api", pr: 22, prState: "open" }
            ]
          }),
          baseDocument({
            id: ticketId("T-3"),
            branch: "polish",
            pr: 30,
            prState: "merged",
            prBase: "ui"
          }),
          baseDocument({
            id: ticketId("T-4"),
            branch: "elsewhere",
            pr: 40,
            prState: "merged",
            prBase: "other"
          }),
          ...[50, 60, 70].map((pr) =>
            baseDocument({
              id: ticketId(`T-${pr}`),
              branch: `late-${pr}`,
              pr,
              prState: "merged",
              prBase: "feat/base"
            })
          )
        ])
        const awaiting = (base: string) =>
          [...docs.documents.values()].flatMap((document) => [
            ...(document.prBase === base &&
            document.prState === "merged" &&
            document.branch !== null &&
            document.lastTransitionedPr !== document.pr
              ? [
                  {
                    ...baseMatch({
                      ticketId: document.id,
                      branch: document.branch
                    }),
                    stacked: false
                  }
                ]
              : []),
            ...(document.stack ?? [])
              .filter(
                (layer) =>
                  layer.base === base &&
                  layer.prState === "merged" &&
                  layer.landed !== true
              )
              .map((layer) => ({
                ...baseMatch({ ticketId: document.id, branch: layer.branch }),
                stacked: true
              }))
          ])
        const index = makeFakeIndex({
          findMergesAwaiting: (_projectId, _repository, base) =>
            Effect.sync(() => awaiting(base))
        })

        yield* GitHubTicketEvents.landMergesInto(
          {
            ticketDocs: docs.shape,
            ticketIndex: index.shape,
            ticketBranchIndex: index.shape,
            ticketDocumentLock: yield* TicketDocumentLock.TicketDocumentLock,
            gitAutomation: gitAutomationTestService()
          },
          "project-1",
          { repoId: "repo-1", isDefault: true },
          "feat/base",
          "delivery-1",
          DateTime.toDate(DateTime.makeUnsafe("2026-05-01T12:00:00Z")),
          new Map(
            [
              [20, "11"],
              [21, "10"],
              [30, "09"],
              [50, "12"],
              [60, "13"]
            ].map(([pr, hour]) => [
              Number(pr),
              DateTime.toDate(DateTime.makeUnsafe(`2026-05-01T${hour}:00:00Z`))
            ])
          )
        )

        expect(docs.documents.get("T-2")).toMatchObject({
          lastTransitionedPr: 20,
          stack: [
            { branch: "ui", prState: "merged", landed: true },
            { branch: "docs", prState: "open" }
          ],
          status: "in_progress"
        })
        expect(docs.documents.get("T-3")).toMatchObject({
          lastTransitionedPr: 30,
          status: "done"
        })
        for (const pr of [50, 60, 70])
          expect(docs.documents.get(`T-${pr}`)?.lastTransitionedPr).toBeNull()
        expect(docs.documents.get("T-4")).toMatchObject({
          lastTransitionedPr: null,
          status: "in_progress"
        })
      })
  )
})

const databaseUrl = process.env.PROJECTPROJECT_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)("GitHubTicketEvents tracing", () => {
  const eventsLayer = GitHubTicketEvents.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(TicketDocs.TicketDocs, {}),
        Layer.mock(TicketIndex.TicketIndex, {}),
        Layer.mock(TicketBranchIndex.TicketBranchIndex, {}),
        Layer.mock(TicketDocumentLock.TicketDocumentLock, {}),
        Layer.mock(ProjectGitAutomation.ProjectGitAutomation, {}),
        PullRequestSnapshots.layer,
        GitSyncSchedule.layer,
        GitTicketSchedule.layer
      )
    ),
    Layer.provide(
      DbLive.pipe(
        Layer.provideMerge(
          PgClient.layer({ url: Redacted.make(databaseUrl ?? "") })
        )
      )
    ),
    Layer.orDie
  )

  plainIt.effect(
    "traces each webhook under its GitHubWebhooks span with the link lookup inside",
    () => {
      const spans: Array<Tracer.NativeSpan> = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        }
      })
      const unknownRepo = {
        installationId: "unknown-installation",
        repositoryId: "unknown-repository",
        branch: "feat/T-1"
      }
      return Effect.gen(function* () {
        const events = yield* GitHubTicketEvents.GitHubTicketEvents
        yield* events.pullRequestChanged(
          {
            ...unknownRepo,
            number: 1,
            title: "T-1",
            body: "",
            state: "open",
            draft: false,
            updatedAt: null,
            baseBranch: "main",
            defaultBranch: "main"
          },
          "delivery-1"
        )
        yield* events.branchDeleted(unknownRepo, "delivery-2")
        yield* events.checkStateChanged(
          {
            ...unknownRepo,
            headSha: "abc",
            checks: "passing",
            updatedAt: DateTime.toDate(DateTime.makeUnsafe(0))
          },
          "delivery-3"
        )
      }).pipe(
        Effect.withTracer(tracer),
        Effect.provide(eventsLayer),
        Effect.map(() =>
          expect(
            spans
              .filter((span) => span.name.startsWith("GitHubWebhooks."))
              .map((span) => ({
                name: span.name,
                parent: Option.getOrNull(
                  Option.map(span.parent, (parent) =>
                    parent._tag === "Span" ? parent.name : "external"
                  )
                )
              }))
          ).toEqual([
            { name: "GitHubWebhooks.pullRequestChanged", parent: null },
            {
              name: "GitHubWebhooks.activeProjectLinksForRepository",
              parent: "GitHubWebhooks.pullRequestChanged"
            },
            { name: "GitHubWebhooks.branchDeleted", parent: null },
            {
              name: "GitHubWebhooks.activeProjectLinksForRepository",
              parent: "GitHubWebhooks.branchDeleted"
            },
            { name: "GitHubWebhooks.checkStateChanged", parent: null },
            {
              name: "GitHubWebhooks.activeProjectLinksForRepository",
              parent: "GitHubWebhooks.checkStateChanged"
            }
          ])
        )
      )
    }
  )
})
