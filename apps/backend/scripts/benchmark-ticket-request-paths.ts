// @effect-diagnostics-next-line nodeBuiltinImport:off
import { randomUUID } from "node:crypto"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { arch, cpus, platform } from "node:os"
import { join, resolve } from "node:path"

import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunServices from "@effect/platform-bun/BunServices"
import { DbLive, PgLive } from "@pp/db"
import { accessLayer, projectScope } from "@pp/server-core/access/testing"
import { passthroughTicketActivity } from "@pp/server-core/activity/testing"
import * as Attachments from "@pp/server-core/attachments/Attachments"
import * as Comments from "@pp/server-core/comments/Comments"
import * as FigmaLinks from "@pp/server-core/figma/FigmaLinks"
import * as GitSyncSchedule from "@pp/server-core/git/GitSyncSchedule"
import * as GitTicketSchedule from "@pp/server-core/git/GitTicketSchedule"
import * as ProjectGitAutomation from "@pp/server-core/git/ProjectGitAutomation"
import * as TicketBranchIndex from "@pp/server-core/git/TicketBranchIndex"
import * as GitHub from "@pp/server-core/github/GitHub"
import * as InstallationLimits from "@pp/server-core/github/InstallationLimits"
import * as ProjectGithub from "@pp/server-core/github/ProjectGithub"
import * as PullRequestSnapshots from "@pp/server-core/github/PullRequestSnapshots"
import * as Groups from "@pp/server-core/groups/Groups"
import * as Library from "@pp/server-core/library/Library"
import * as KeyedLock from "@pp/server-core/locks/KeyedLock"
import * as Markdown from "@pp/server-core/markdown/Markdown"
import { FinishedStatuses } from "@pp/server-core/projects/FinishedStatuses"
import * as ProjectDocs from "@pp/server-core/projects/ProjectDocs"
import * as ProjectMembers from "@pp/server-core/projects/ProjectMembers"
import * as Projects from "@pp/server-core/projects/Projects"
import * as TicketIndexServices from "@pp/server-core/tickets/indexLayer"
import * as TicketServices from "@pp/server-core/tickets/layer"
import { FakeTicketPublishing } from "@pp/server-core/tickets/testing"
import * as TicketCommands from "@pp/server-core/tickets/TicketCommands"
import * as TicketDocs from "@pp/server-core/tickets/TicketDocs"
import * as TicketDocumentLock from "@pp/server-core/tickets/ticketDocumentLock"
import * as TicketQueries from "@pp/server-core/tickets/TicketQueries"
import * as Users from "@pp/server-core/users/Users"
import {
  ActivityActor,
  encodeCursor,
  GroupDetail,
  GroupId,
  padNumericIdSort,
  ProjectDetail,
  ProjectKey,
  TagName,
  TicketStatus,
  TypeKey,
  ProjectScope
} from "@pp/shared"
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Schema from "effect/Schema"
import matter from "gray-matter"
import { Client } from "pg"

import type {
  BenchmarkReport,
  BenchmarkResult
} from "./ticket-benchmark-report"

const decodeProjectKey = Schema.decodeUnknownSync(ProjectKey)
const decodeProjectDetail = Schema.decodeUnknownSync(ProjectDetail)
const decodeGroupDetail = Schema.decodeUnknownSync(GroupDetail)
const decodeGroupId = Schema.decodeUnknownSync(GroupId)
const decodeTicketStatus = Schema.decodeUnknownSync(TicketStatus)
const decodeTagName = Schema.decodeUnknownSync(TagName)
const orgSlug = "benchmark"
const userId = "benchmark-user"

type HostEnvironmentShape = Readonly<{
  platform: string
  architecture: string
}>

class HostEnvironment extends Context.Service<
  HostEnvironment,
  HostEnvironmentShape
>()("@pp/backend/benchmark/HostEnvironment") {}

const HostEnvironmentLive = Layer.effect(
  HostEnvironment,
  Effect.all({
    platform: Effect.sync(platform),
    architecture: Effect.sync(arch)
  })
)

const benchmarkProject = decodeProjectDetail({
  org: orgSlug,
  slug: "benchmark",
  key: "T",
  name: "Benchmark",
  icon: "B",
  color: "#000000",
  createdBy: userId,
  createdAt: "2026-01-01T00:00:00.000Z",
  github: null,
  banner: null,
  iconImage: null,
  setup: {
    workflowReviewedAt: null,
    invitePeopleDismissedAt: null,
    connectGithubDismissedAt: null
  },
  body: "",
  members: [
    {
      id: userId,
      username: "benchmark",
      name: "Benchmark User",
      email: "benchmark@example.com",
      image: null,
      role: "pm"
    }
  ],
  pendingMembers: [],
  permissions: projectScope("member", "pm").permissions.grants
})

interface Options {
  readonly ticketCount: number
  readonly sampleCount: number
  readonly concurrencies: ReadonlyArray<number>
  readonly projectsRoot: string
  readonly variant: string
  readonly round: number
  readonly operation: string | undefined
  readonly json: boolean
}

interface Sample {
  readonly durationMs: number
  readonly failure: string | null
}

const argumentValue = (name: string) => {
  const prefix = `${name}=`
  const inline = process.argv.find((argument) => argument.startsWith(prefix))
  if (inline) return inline.slice(prefix.length)
  const index = process.argv.indexOf(name)
  if (index < 0 || index + 1 >= process.argv.length) return undefined
  const value = process.argv[index + 1]
  return value.startsWith("-") ? undefined : value
}

const positiveInteger = (
  value: string | undefined,
  fallback: number,
  name: string
) => {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`)
  }
  return parsed
}

const parseConcurrencies = (value: string | undefined) => {
  if (value === undefined) return [1, 8, 32]
  const values = value
    .split(",")
    .map((part) => positiveInteger(part.trim(), 1, "--concurrency"))
  if (values.length === 0) throw new Error("--concurrency cannot be empty")
  return [...new Set(values)]
}

const parseOptions = () => {
  const ticketCount = positiveInteger(
    argumentValue("--tickets"),
    10_000,
    "--tickets"
  )
  if (ticketCount < 20) throw new Error("--tickets must be at least 20")
  const projectsDir = process.env.PROJECTS_DIR
  if (!projectsDir) throw new Error("PROJECTS_DIR is not set")
  return {
    ticketCount,
    sampleCount: positiveInteger(argumentValue("--samples"), 100, "--samples"),
    concurrencies: parseConcurrencies(argumentValue("--concurrency")),
    projectsRoot: resolve(projectsDir),
    operation: argumentValue("--operation"),
    variant: argumentValue("--variant") ?? "working-tree",
    round: positiveInteger(argumentValue("--round"), 1, "--round"),
    json: process.argv.includes("--json")
  }
}

const bodySizeKiB = (index: number) => {
  if (index % 20 === 0) return 64
  if (index % 4 === 0) return 16
  return 4
}

const makeBody = (index: number) => {
  const targetLength = bodySizeKiB(index) * 1_024
  const heading = `# Benchmark ticket ${index + 1}\n\n`
  const paragraph =
    "A representative markdown paragraph with enough text to exercise ticket document reads and writes.\n\n"
  const repeats = Math.ceil((targetLength - heading.length) / paragraph.length)
  return `${heading}${paragraph.repeat(Math.max(0, repeats))}`.slice(
    0,
    targetLength
  )
}

const rareTicketNumber = (ticketCount: number) => {
  const candidate = Math.max(1, Math.floor(ticketCount * 0.73))
  return Math.min(ticketCount, candidate % 20 === 0 ? candidate + 1 : candidate)
}

const fixtureFor = (index: number, ticketCount: number) => {
  const number = index + 1
  const createdAt = new Date(Date.UTC(2026, 0, 1) + number * 1_000)
  const updatedAt = new Date(createdAt.getTime() + (number % 30) * 60_000)
  const merged = number % 24 === 0
  return {
    number,
    id: `T-${number}`,
    title:
      number === rareTicketNumber(ticketCount)
        ? "Unique latency sentinel"
        : number % 10 === 0
          ? `Performance benchmark ticket ${number}`
          : `Benchmark ticket ${number}`,
    status:
      number % 5 === 0
        ? ("done" as const)
        : number % 3 === 0
          ? ("in_progress" as const)
          : ("todo" as const),
    type: Match.value(number % 4).pipe(
      Match.when(0, () => "bug" as const),
      Match.when(1, () => "feat" as const),
      Match.when(2, () => "chore" as const),
      Match.orElse(() => null)
    ),
    priority: Match.value(number % 3).pipe(
      Match.when(0, () => "high" as const),
      Match.when(1, () => "med" as const),
      Match.orElse(() => "low" as const)
    ),
    tags:
      number % 10 === 0
        ? ["performance", "backend"]
        : number % 2 === 0
          ? ["backend"]
          : number % 7 === 0
            ? ["frontend"]
            : [],
    assignees:
      number % 4 === 0
        ? [userId]
        : number % 7 === 0
          ? ["benchmark-user-2"]
          : [],
    branch: number % 6 === 0 ? `feat/T-${number}` : null,
    pr: number % 12 === 0 ? number : null,
    prState: number % 12 === 0 ? (merged ? "merged" : "open") : null,
    lastTransitionedPr: merged ? number : null,
    archivedAt: number % 20 === 0 ? updatedAt.toISOString() : null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  }
}

const ticketContent = (index: number, ticketCount: number) => {
  const fixture = fixtureFor(index, ticketCount)
  return matter.stringify(makeBody(index), {
    id: fixture.id,
    title: fixture.title,
    status: fixture.status,
    type: fixture.type,
    priority: fixture.priority,
    tags: fixture.tags,
    branch: fixture.branch,
    pr: fixture.pr,
    prState: fixture.prState,
    lastTransitionedPr: fixture.lastTransitionedPr,
    assignees: fixture.assignees,
    archivedAt: fixture.archivedAt,
    createdBy: userId,
    createdAt: fixture.createdAt,
    updatedAt: fixture.updatedAt
  })
}

const percentile = (sorted: ReadonlyArray<number>, value: number) => {
  if (sorted.length === 0) return 0
  const index = Math.max(0, Math.ceil(sorted.length * value) - 1)
  return sorted[Math.min(index, sorted.length - 1)]
}

const round = (value: number) => Math.round(value * 100) / 100

const timed = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeNanos
    const exit = yield* Effect.exit(effect)
    const finishedAt = yield* Clock.currentTimeNanos
    return {
      durationMs: Number(finishedAt - startedAt) / 1_000_000,
      failure: Exit.isSuccess(exit) ? null : Cause.pretty(exit.cause)
    } satisfies Sample
  })

const runWorkload = <A, E>(
  operation: string,
  concurrency: number,
  sampleCount: number,
  effectFor: (sample: number) => Effect.Effect<A, E>
) =>
  Effect.gen(function* () {
    const warmupCount = Math.min(10, sampleCount)
    yield* Effect.forEach(
      Array.from({ length: warmupCount }, (_, index) => index),
      (sample) => timed(effectFor(sample)),
      { concurrency, discard: true }
    )

    const startedAt = yield* Clock.currentTimeNanos
    const samples = yield* Effect.forEach(
      Array.from({ length: sampleCount }, (_, index) => index + warmupCount),
      (sample) => timed(effectFor(sample)),
      { concurrency }
    )
    const finishedAt = yield* Clock.currentTimeNanos
    const wallTimeMs = Number(finishedAt - startedAt) / 1_000_000
    const successful = samples
      .filter((sample) => sample.failure === null)
      .map((sample) => sample.durationMs)
      .toSorted((left, right) => left - right)
    const failures = samples.filter((sample) => sample.failure !== null)

    return {
      operation,
      concurrency,
      samples: sampleCount,
      failures: failures.length,
      p50Ms: round(percentile(successful, 0.5)),
      p95Ms: round(percentile(successful, 0.95)),
      p99Ms: round(percentile(successful, 0.99)),
      throughputPerSecond: round(successful.length / (wallTimeMs / 1_000)),
      wallTimeMs: round(wallTimeMs),
      firstFailure: failures[0]?.failure ?? null
    }
  })

const unexpected = (method: string) =>
  Effect.die(new Error(`unexpected ${method} call`))

const FakeProjects = Layer.mergeAll(
  Layer.succeed(Projects.Projects, {
    list: () => unexpected("Projects.list"),
    listPaged: () => unexpected("Projects.listPaged"),
    create: () => unexpected("Projects.create"),
    get: () => Effect.succeed(benchmarkProject),
    key: () => Effect.succeed(decodeProjectKey("T")),
    update: () => unexpected("Projects.update"),
    updateSetup: () => unexpected("Projects.updateSetup"),
    remove: () => unexpected("Projects.remove")
  } satisfies Projects.Projects["Service"]),
  Layer.mock(ProjectGithub.ProjectGithub, {
    integration: () => Effect.succeed(null)
  }),
  Layer.mock(ProjectMembers.ProjectMembers, {
    memberIds: () => Effect.succeed(new Set([userId]))
  })
)

const makeFakeGroups = (ticketCount: number) => {
  const group = decodeGroupDetail({
    id: "G-1",
    name: "Benchmark group",
    kind: "epic",
    tickets: Array.from(
      { length: Math.floor(ticketCount / 4) },
      (_, index) => `T-${(index + 1) * 4}`
    ),
    color: "#000000",
    startsAt: null,
    endsAt: null,
    completedAt: null,
    createdBy: userId,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    body: ""
  })
  return Layer.succeed(Groups.Groups, {
    list: () => unexpected("Groups.list"),
    listPaged: () => unexpected("Groups.listPaged"),
    listSprintsPaged: () => unexpected("Groups.listSprintsPaged"),
    get: () => Effect.succeed(group),
    create: () => unexpected("Groups.create"),
    update: () => unexpected("Groups.update"),
    updateTickets: () => unexpected("Groups.updateTickets"),
    addTickets: () => unexpected("Groups.addTickets"),
    removeTickets: () => unexpected("Groups.removeTickets"),
    complete: () => unexpected("Groups.complete"),
    remove: () => unexpected("Groups.remove"),
    documents: () => Effect.succeed([group]),
    ensureSprintAssignable: () => Effect.void,
    withSprints: (use) => use(new Map()),
    setSprintMembership: () => Effect.void,
    removeTicketFromAllGroups: () => Effect.void
  } satisfies Groups.Groups["Service"])
}

const FakeGitHub = Layer.succeed(GitHub.GitHub, {
  listInstallationRepos: () => unexpected("GitHub.listInstallationRepos"),
  verifyInstallationRepo: () => unexpected("GitHub.verifyInstallationRepo"),
  createBranchAsUser: () => unexpected("GitHub.createBranchAsUser"),
  openPullRequestAsUser: () => unexpected("GitHub.openPullRequestAsUser"),
  fetchInstallationProjectStates: () =>
    unexpected("GitHub.fetchInstallationProjectStates"),
  fetchUserProjectStates: () => unexpected("GitHub.fetchUserProjectStates"),
  discoverUserProjectStates: () =>
    unexpected("GitHub.discoverUserProjectStates"),
  branchExistsUser: () => unexpected("GitHub.branchExistsUser"),
  discoverInstallationProjectStates: () =>
    unexpected("GitHub.discoverInstallationProjectStates"),
  listInstallationBranches: () => unexpected("GitHub.listInstallationBranches"),
  branchExistsInstallation: () => unexpected("GitHub.branchExistsInstallation")
} satisfies GitHub.GitHub["Service"])

const FakeComments = Layer.succeed(Comments.Comments, {
  list: () => unexpected("Comments.list"),
  prepareList: () => unexpected("Comments.prepareList"),
  create: () => unexpected("Comments.create"),
  importHistorical: () => unexpected("Comments.importHistorical"),
  edit: () => unexpected("Comments.edit"),
  resolve: () => unexpected("Comments.resolve"),
  recordTicket: () => unexpected("Comments.recordTicket"),
  remove: () => unexpected("Comments.remove")
} satisfies Comments.Comments["Service"])

const FakeFigmaLinks = Layer.succeed(FigmaLinks.FigmaLinks, {
  reconcileTicket: () => Effect.void,
  listForTicket: () => unexpected("FigmaLinks.listForTicket"),
  resolveThumbnailUrl: () => unexpected("FigmaLinks.resolveThumbnailUrl")
} satisfies FigmaLinks.FigmaLinks["Service"])

const FakeUsers = Layer.succeed(Users.Users, {
  findByEmail: () => unexpected("Users.findByEmail"),
  findManyByIds: () => Effect.succeed([]),
  identitiesByIds: () => Effect.succeed([])
} satisfies Users.Users["Service"])

const FakeAttachments = Layer.succeed(Attachments.Attachments, {
  prepare: () => unexpected("Attachments.prepare"),
  commit: () => unexpected("Attachments.commit"),
  prepareForDoc: () => unexpected("Attachments.prepareForDoc"),
  commitForDoc: () => unexpected("Attachments.commitForDoc"),
  storeBytes: () => unexpected("Attachments.storeBytes"),
  resolveForServing: () => unexpected("Attachments.resolveForServing"),
  reconcile: () => Effect.void,
  orphanProject: () => unexpected("Attachments.orphanProject"),
  listForOrg: () => unexpected("Attachments.listForOrg"),
  summarizeForOrg: () => unexpected("Attachments.summarizeForOrg"),
  deleteForOrg: () => unexpected("Attachments.deleteForOrg"),
  missingIds: () => Effect.succeed([]),
  reapOnce: () => unexpected("Attachments.reapOnce"),
  dedupeOnce: () => unexpected("Attachments.dedupeOnce")
} satisfies Attachments.Attachments["Service"])

const PassthroughLibrary = Layer.mock(Library.Library, {
  syncedResolver: () => Effect.succeed((body) => Effect.succeed(body))
})

const DocsLive = TicketDocs.layer.pipe(
  Layer.provide(FakeTicketPublishing),
  Layer.provide(KeyedLock.layer),
  Layer.provide(FinishedStatuses.baseline),
  Layer.provide(passthroughTicketActivity),
  Layer.provide(Markdown.layer),
  Layer.provideMerge(Layer.merge(BunServices.layer, BunCrypto.layer))
)
const DatabaseLive = DbLive.pipe(Layer.provideMerge(PgLive))
const IndexLive = TicketIndexServices.layer.pipe(
  Layer.provide(DocsLive),
  Layer.provide(DatabaseLive)
)
const BenchmarkLive = (options: Options) =>
  TicketServices.layer.pipe(
    Layer.provide(PassthroughLibrary),
    Layer.provide(
      Layer.mergeAll(
        DocsLive,
        DatabaseLive,
        IndexLive,
        TicketBranchIndex.layer.pipe(Layer.provide(DatabaseLive)),
        PullRequestSnapshots.layer.pipe(Layer.provide(DatabaseLive)),
        GitSyncSchedule.layer.pipe(Layer.provide(DatabaseLive)),
        GitTicketSchedule.layer.pipe(Layer.provide(DatabaseLive)),
        InstallationLimits.layer.pipe(Layer.provide(DatabaseLive)),
        FakeProjects,
        Layer.mock(ProjectGitAutomation.ProjectGitAutomation, {}),
        Layer.mock(ProjectDocs.ProjectDocs, {
          read: (_org, slug) => Effect.succeed({ ...benchmarkProject, slug })
        }),
        makeFakeGroups(options.ticketCount),
        FakeGitHub,
        FakeComments,
        FakeAttachments,
        FakeFigmaLinks,
        FakeUsers,
        TicketDocumentLock.layer,
        FinishedStatuses.baseline,
        passthroughTicketActivity,
        accessLayer({})
      )
    )
  )

const seedFixture = async (
  options: Options,
  projectSlug: string,
  organizationId: string,
  projectId: string
) => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query(
      `insert into organization (id, name, slug, created_at)
       values ($1, 'Benchmark', $2, now())`,
      [organizationId, orgSlug]
    )
    await client.query(
      `insert into project_index
       (id, slug, organization_id, key, name, icon, color,
          next_ticket_number, created_by, created_at)
       values ($1, $2, $3, 'T', 'Benchmark', 'B', '#000000', $4, $5, now())`,
      [projectId, projectSlug, organizationId, options.ticketCount + 1, userId]
    )
    await client.query(
      `insert into ticket_index
         (organization_id, project_id, ticket_id,
          title, status, type, priority, rank, tags, assignees, branch, pr,
          pr_state, last_transitioned_pr, archived_at, created_by, created_at,
          updated_at)
       select $1, $2, 'T-' || value,
          case
            when value = $5 then 'Unique latency sentinel'
            when value % 10 = 0 then 'Performance benchmark ticket ' || value
            else 'Benchmark ticket ' || value
          end,
          case
            when value % 5 = 0 then 'done'
            when value % 3 = 0 then 'in_progress'
            else 'todo'
          end,
          case
            when value % 4 = 0 then 'bug'
            when value % 4 = 1 then 'feat'
            when value % 4 = 2 then 'chore'
            else null
          end,
          case
            when value % 3 = 0 then 'high'
            when value % 3 = 1 then 'med'
            else 'low'
          end,
          'a' || lpad(value::text, 8, '0') || 'V',
          case
            when value % 10 = 0 then array['performance', 'backend']::text[]
            when value % 2 = 0 then array['backend']::text[]
            when value % 7 = 0 then array['frontend']::text[]
            else '{}'::text[]
          end,
          case
            when value % 4 = 0 then array[$3]::text[]
            when value % 7 = 0 then array['benchmark-user-2']::text[]
            else '{}'::text[]
          end,
          case when value % 6 = 0 then 'feat/T-' || value else null end,
          case when value % 12 = 0 then value else null end,
          case
            when value % 24 = 0 then 'merged'
            when value % 12 = 0 then 'open'
            else null
          end,
          case when value % 24 = 0 then value else null end,
          case
            when value % 20 = 0
              then '2026-01-01T00:00:00.000Z'::timestamptz
                + value * interval '1 second'
                + (value % 30) * interval '1 minute'
            else null
          end,
          $3,
          '2026-01-01T00:00:00.000Z'::timestamptz
            + value * interval '1 second',
          '2026-01-01T00:00:00.000Z'::timestamptz
            + value * interval '1 second'
            + (value % 30) * interval '1 minute'
       from generate_series(1, $4) as value`,
      [
        organizationId,
        projectId,
        userId,
        options.ticketCount,
        rareTicketNumber(options.ticketCount)
      ]
    )
  } finally {
    await client.end()
  }

  const ticketDirectory = join(
    options.projectsRoot,
    "orgs",
    orgSlug,
    "projects",
    projectSlug,
    "tickets"
  )
  await mkdir(ticketDirectory, { recursive: true })
  const workerCount = Math.min(32, options.ticketCount)
  await Promise.all(
    Array.from({ length: workerCount }, async (_, worker) => {
      for (
        let index = worker;
        index < options.ticketCount;
        index += workerCount
      ) {
        await writeFile(
          join(ticketDirectory, `T-${index + 1}.md`),
          ticketContent(index, options.ticketCount)
        )
      }
    })
  )
}

const cleanupFixture = async (
  options: Options,
  projectSlug: string,
  organizationId: string
) => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query("delete from organization where id = $1", [
      organizationId
    ])
  } finally {
    await client.end()
  }
  await rm(
    join(options.projectsRoot, "orgs", orgSlug, "projects", projectSlug),
    { recursive: true, force: true }
  )
}

const verify = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  predicate: (value: A) => boolean,
  message: string
) =>
  effect.pipe(
    Effect.flatMap((value) =>
      predicate(value) ? Effect.void : Effect.fail(new Error(message))
    )
  )

const benchmarkProgram = (
  options: Options,
  projectSlug: string,
  organizationId: string,
  projectId: string
) =>
  Effect.gen(function* () {
    const commands = yield* TicketCommands.TicketCommands
    const queries = yield* TicketQueries.TicketQueries
    const results: Array<BenchmarkResult> = []
    const fixtures = Array.from({ length: options.ticketCount }, (_, index) =>
      fixtureFor(index, options.ticketCount)
    )
    const activeTicketCount = fixtures.filter(
      (fixture) => fixture.archivedAt === null
    ).length
    const activeBugCount = fixtures.filter(
      (fixture) => fixture.archivedAt === null && fixture.type === "bug"
    ).length
    const defaultPageSize = Math.min(50, activeTicketCount)
    const inProgress = decodeTicketStatus("in_progress")
    const performanceTag = decodeTagName("performance")
    const groupId = decodeGroupId("G-1")
    const deepNumber = Math.max(1, Math.floor(options.ticketCount / 2))
    const deepId = `T-${deepNumber}`
    const deepCursor = encodeCursor({
      id: deepId,
      sort: padNumericIdSort(deepId) ?? deepId
    })
    let targetOffset = 0
    const targetId = (sample: number) =>
      `T-${((targetOffset + sample) % options.ticketCount) + 1}`
    const scope = projectScope("member", "developer", {
      userId,
      orgSlug,
      slug: projectSlug,
      organizationId,
      projectId
    })
    const measure = <A, E>(
      operation: string,
      effectFor: (
        sample: number
      ) => Effect.Effect<A, E, ProjectScope | ActivityActor>
    ) =>
      options.operation !== undefined && options.operation !== operation
        ? Effect.void
        : Effect.forEach(
            options.concurrencies,
            (concurrency) =>
              runWorkload(
                operation,
                concurrency,
                options.sampleCount,
                (sample) =>
                  effectFor(sample).pipe(
                    Effect.provideService(ProjectScope, scope),
                    Effect.provideService(
                      ActivityActor,
                      ActivityActor.user(userId)
                    )
                  )
              ).pipe(
                Effect.tap((result) =>
                  Effect.sync(() => {
                    results.push(result)
                    targetOffset +=
                      options.sampleCount + Math.min(10, options.sampleCount)
                  })
                )
              ),
            { concurrency: 1, discard: true }
          )

    yield* measure("list-default", () =>
      verify(
        queries.list({
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length === defaultPageSize &&
          page.items.every(({ ticket }) => ticket.archivedAt === null),
        "default ticket list returned an unexpected page"
      )
    )
    yield* measure("list-deep-cursor", () =>
      verify(
        queries.list({
          sort: { key: "id", dir: "asc" },
          cursor: deepCursor
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(
            ({ ticket }) => Number(ticket.id.slice(2)) > deepNumber
          ),
        "deep ticket cursor returned an unexpected page"
      )
    )
    yield* measure("list-filter-status", () =>
      verify(
        queries.list({
          status: [inProgress],
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(
            ({ ticket }) =>
              ticket.status === inProgress && ticket.archivedAt === null
          ),
        "status-filtered ticket list returned unexpected tickets"
      )
    )
    yield* measure("list-filter-tag", () =>
      verify(
        queries.list({
          tags: [performanceTag],
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(({ ticket }) =>
            ticket.tags.includes(performanceTag)
          ),
        "tag-filtered ticket list returned unexpected tickets"
      )
    )
    yield* measure("list-filter-assignee", () =>
      verify(
        queries.list({
          assignee: ["mine"],
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(({ ticket }) => ticket.assignees.includes(userId)),
        "assignee-filtered ticket list returned unexpected tickets"
      )
    )
    yield* measure("list-archived", () =>
      verify(
        queries.list({
          archived: true,
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(({ ticket }) => ticket.archivedAt !== null),
        "archived ticket list returned active tickets"
      )
    )
    yield* measure("list-filter-group", () =>
      verify(
        queries.list({
          groupId: [groupId],
          sort: { key: "created", dir: "desc" }
        }),
        (page) =>
          page.items.length > 0 &&
          page.items.every(
            ({ ticket }) => Number(ticket.id.slice(2)) % 4 === 0
          ),
        "group-filtered ticket list returned unexpected tickets"
      )
    )
    yield* measure("count-filtered", () =>
      verify(
        queries.count({
          type: [TypeKey.make("bug")]
        }),
        (counts) =>
          counts.total === activeBugCount &&
          Object.values(counts.byStatus).reduce(
            (total, count) => total + count,
            0
          ) === activeBugCount,
        "filtered ticket count returned unexpected totals"
      )
    )
    yield* measure("search-common", () =>
      verify(
        queries.search({
          q: "benchmark",
          limit: 100
        }),
        (found) =>
          found.length === Math.min(100, activeTicketCount - 1) &&
          found.every((ticket) =>
            ticket.title.toLowerCase().includes("benchmark")
          ),
        "common ticket search returned unexpected tickets"
      )
    )
    yield* measure("search-rare", () =>
      verify(
        queries.search({
          q: "unique latency sentinel",
          limit: 100
        }),
        (found) =>
          found.length === 1 &&
          found[0].id === `T-${rareTicketNumber(options.ticketCount)}`,
        "rare ticket search did not return its unique ticket"
      )
    )
    yield* measure("search-empty", () =>
      verify(
        queries.search({
          q: "no-ticket-has-this-title",
          limit: 100
        }),
        (found) => found.length === 0,
        "empty ticket search returned a ticket"
      )
    )
    yield* measure("detail", (sample) => {
      const id = targetId(sample)
      return verify(
        queries.get(id),
        (ticket) => ticket.id === id,
        `ticket detail returned the wrong ticket for ${id}`
      )
    })
    yield* measure("update-metadata", (sample) => {
      const title = `Updated benchmark ticket ${sample}`
      return verify(
        commands.update(targetId(sample), {
          title
        }),
        ({ ticket }) => ticket.title === title,
        "metadata update did not return the updated title"
      )
    })
    yield* measure("update-body", (sample) => {
      const body = makeBody(sample)
      return verify(
        commands.update(targetId(sample), {
          body
        }),
        ({ ticket }) => ticket.body === body,
        "body update did not return the updated body"
      )
    })
    yield* measure("update-body-with-ticket-mentions", (sample) => {
      const body = `${makeBody(sample)}\n\nSee [first](mention:ticket/T-1), [middle](mention:ticket/T-${Math.max(1, Math.floor(options.ticketCount / 2))}), and [last](mention:ticket/T-${options.ticketCount}).\n`
      return verify(
        commands.update(targetId(sample), {
          body
        }),
        ({ ticket }) => ticket.body === body,
        "body update with mentions did not return the updated body"
      )
    })
    const createdIds = new Set<string>()
    yield* measure("create", (sample) => {
      const title = `Created benchmark ticket ${sample}`
      const body = makeBody(sample)
      return verify(
        commands.create({ title, body }),
        (ticket) => {
          const unique = !createdIds.has(ticket.id)
          createdIds.add(ticket.id)
          return (
            unique &&
            ticket.id.startsWith("T-") &&
            ticket.title === title &&
            ticket.body === body
          )
        },
        "ticket create returned duplicate or unexpected content"
      )
    })

    return results
  }).pipe(Effect.provide(BenchmarkLive(options)))

const printReport = (report: {
  readonly variant: string
  readonly round: number
  readonly ticketCount: number
  readonly seedTimeMs: number
  readonly results: ReadonlyArray<BenchmarkResult>
}) => {
  console.log(
    `${report.variant} round ${report.round}: ${report.ticketCount} tickets, seed ${report.seedTimeMs} ms`
  )
  console.table(
    report.results.map((result) => ({
      operation: result.operation,
      concurrency: result.concurrency,
      failures: result.failures,
      "p50 ms": result.p50Ms,
      "p95 ms": result.p95Ms,
      "p99 ms": result.p99Ms,
      "ops/sec": result.throughputPerSecond
    }))
  )
}

async function main() {
  const options = parseOptions()
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required")
  const suffix =
    `${options.variant}-${options.ticketCount}-${options.round}-${process.pid}`
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
  const projectSlug = `bench-${suffix}`
  const organizationId = `bench-org-${suffix}`
  const projectId = randomUUID()
  try {
    const seedStartedAt = performance.now()
    await seedFixture(options, projectSlug, organizationId, projectId)
    const seedTimeMs = round(performance.now() - seedStartedAt)
    const results = await Effect.runPromise(
      benchmarkProgram(options, projectSlug, organizationId, projectId)
    )
    const host = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* HostEnvironment
      }).pipe(Effect.provide(HostEnvironmentLive))
    )
    if (results.length === 0)
      throw new Error(`Unknown operation: ${options.operation}`)
    const report: BenchmarkReport = {
      generatedAt: new Date().toISOString(),
      environment: {
        platform: host.platform,
        architecture: host.architecture,
        cpuCount: cpus().length,
        bunVersion: Bun.version
      },
      variant: options.variant,
      round: options.round,
      ticketCount: options.ticketCount,
      sampleCount: options.sampleCount,
      concurrencies: options.concurrencies,
      seedTimeMs,
      results
    }
    if (options.json) console.log(JSON.stringify(report))
    else printReport(report)
  } finally {
    await cleanupFixture(options, projectSlug, organizationId)
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
