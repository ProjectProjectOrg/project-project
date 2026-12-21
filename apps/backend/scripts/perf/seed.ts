import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import {
  account,
  commentIndex,
  docIndex,
  inboxEntry,
  member,
  organization,
  projectIndex,
  projectKey,
  projectMember,
  projectStatus,
  projectTag,
  sidebarPin,
  ticketActivity,
  ticketIndex,
  ticketRelationIndex,
  ticketSubscription,
  user,
  userSettings
} from "@pp/db/schema"
import {
  serializeCommentsRegion,
  type CommentBlock
} from "@pp/server-core/comments/comments-region"
import {
  markdownFileContent,
  ticketFileBody
} from "@pp/server-core/markdown/fileContent"
import {
  BASELINE_STATUS_SEED,
  defaultChipColors,
  defaultEditorPreference,
  TypeKey,
  type InboxEventEncoded,
  type TicketActivityChangeEncoded
} from "@pp/shared"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Pool } from "pg"

const makeOrderKeys = (count: number) =>
  Array.from(
    { length: count },
    (_, idx) => `a${String(idx + 1).padStart(5, "0")}`
  )

import { adminPool, server } from "../agent/database"

const BASE_TIME = Date.parse("2026-10-01T12:00:00.000Z")
const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

const createPrng = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const deterministicUuid = (namespace: number, index: number) => {
  const a = (namespace >>> 0).toString(16).padStart(8, "0")
  const b = ((index >>> 16) & 0xffff).toString(16).padStart(4, "0")
  const c = (0x4000 | (index & 0x0fff)).toString(16).padStart(4, "0")
  const d = (0x8000 | ((namespace ^ index) & 0x3fff))
    .toString(16)
    .padStart(4, "0")
  const e = (
    (Math.imul(index + 1, 2654435761) >>> 0).toString(16) +
    (namespace & 0xffff).toString(16).padStart(4, "0")
  )
    .padStart(12, "0")
    .slice(0, 12)
  return `${a}-${b}-${c}-${d}-${e}`
}

const SEARCH_VOCAB = [
  "postgres",
  "webhook",
  "oauth",
  "caching",
  "sidebar",
  "migration",
  "keyboard",
  "markdown",
  "backfill",
  "latency",
  "hydration",
  "sprint",
  "backlog",
  "attachment",
  "permission",
  "reconciler",
  "indexing",
  "snapshot",
  "telemetry",
  "compression"
] as const

const TITLE_ACTIONS = [
  "Optimize",
  "Fix",
  "Refactor",
  "Audit",
  "Streamline",
  "Investigate",
  "Add",
  "Stabilize",
  "Simplify",
  "Benchmark"
] as const

const TITLE_SUBJECTS = [
  "query planner for ticket lists",
  "session cookie validation path",
  "markdown comment region parsing",
  "sprint board card dragging",
  "inbox unread counter rollout",
  "github webhook retry delivery",
  "sidebar pin ordering sync",
  "full-text search snippet ranking",
  "attachment preview caching",
  "bulk ticket status updates",
  "oauth token refresh window",
  "keyboard navigation sequence",
  "postgres connection pool limits",
  "project export archive streaming",
  "activity feed coalescing logic"
] as const

const TAG_NAMES = [
  "backend",
  "frontend",
  "perf",
  "database",
  "auth",
  "ux",
  "api",
  "infra",
  "security",
  "sync"
] as const

const TAG_COLORS = [
  "#e06c75",
  "#61afef",
  "#98c379",
  "#e5c07b",
  "#c678dd",
  "#56b6c2",
  "#d19a66",
  "#be5046",
  "#7ec8e3",
  "#a9b665"
] as const

const PRIORITIES = ["low", "med", "high"] as const
const TYPES = ["feat", "bug", "chore", null] as const
const POINTS = [1, 2, 3, 5, 8, 13] as const

const PROJECT_SPECS = [
  {
    id: deterministicUuid(100, 1),
    orgId: "perf-org-acme",
    orgSlug: "acme",
    slug: "core",
    key: "CORE",
    name: "Core Platform",
    icon: "Cpu",
    color: "#61afef",
    estimation: "points" as const,
    ticketCount: 400,
    sprintCount: 6,
    epicCount: 8,
    devRole: "developer" as const
  },
  {
    id: deterministicUuid(100, 2),
    orgId: "perf-org-acme",
    orgSlug: "acme",
    slug: "web",
    key: "WEB",
    name: "Web Application",
    icon: "Globe",
    color: "#98c379",
    estimation: "points" as const,
    ticketCount: 250,
    sprintCount: 4,
    epicCount: 4,
    devRole: "developer" as const
  },
  {
    id: deterministicUuid(100, 3),
    orgId: "perf-org-acme",
    orgSlug: "acme",
    slug: "mobile",
    key: "MOB",
    name: "Mobile Client",
    icon: "Smartphone",
    color: "#e5c07b",
    estimation: "off" as const,
    ticketCount: 150,
    sprintCount: 3,
    epicCount: 2,
    devRole: "tester" as const
  },
  {
    id: deterministicUuid(100, 4),
    orgId: "perf-org-acme",
    orgSlug: "acme",
    slug: "secret",
    key: "SEC",
    name: "Security Operations",
    icon: "Shield",
    color: "#e06c75",
    estimation: "off" as const,
    ticketCount: 50,
    sprintCount: 2,
    epicCount: 1,
    devRole: null
  },
  {
    id: deterministicUuid(100, 5),
    orgId: "perf-org-beta",
    orgSlug: "beta",
    slug: "sandbox",
    key: "SBX",
    name: "Beta Sandbox",
    icon: "Box",
    color: "#c678dd",
    estimation: "off" as const,
    ticketCount: 30,
    sprintCount: 1,
    epicCount: 1,
    devRole: null
  }
] as const

const USER_SPECS = [
  {
    id: "perf-pm",
    name: "Ada Lovelace",
    email: "pm@perf.test",
    username: "ada",
    acmeRole: "owner",
    betaRole: "owner"
  },
  {
    id: "perf-dev",
    name: "Linus Torvalds",
    email: "dev@perf.test",
    username: "linus",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-client",
    name: "Grace Hopper",
    email: "client@perf.test",
    username: "grace",
    acmeRole: "guest",
    betaRole: null
  },
  {
    id: "perf-u1",
    name: "Ken Thompson",
    email: "u1@perf.test",
    username: "ken",
    acmeRole: "admin",
    betaRole: null
  },
  {
    id: "perf-u2",
    name: "Barbara Liskov",
    email: "u2@perf.test",
    username: "barbara",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u3",
    name: "Donald Knuth",
    email: "u3@perf.test",
    username: "donald",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u4",
    name: "Margaret Hamilton",
    email: "u4@perf.test",
    username: "margaret",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u5",
    name: "Alan Kay",
    email: "u5@perf.test",
    username: "alan",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u6",
    name: "Radia Perlman",
    email: "u6@perf.test",
    username: "radia",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u7",
    name: "Leslie Lamport",
    email: "u7@perf.test",
    username: "leslie",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u8",
    name: "Frances Allen",
    email: "u8@perf.test",
    username: "frances",
    acmeRole: "member",
    betaRole: null
  },
  {
    id: "perf-u9",
    name: "Tim Berners-Lee",
    email: "u9@perf.test",
    username: "tim",
    acmeRole: "member",
    betaRole: null
  }
] as const

const TEAM_USER_IDS = USER_SPECS.filter((u) => u.id !== "perf-client").map(
  (u) => u.id
)

const resolveDatabaseUrl = async (root: string) => {
  if (process.env.PERF_DATABASE_URL) {
    return { url: process.env.PERF_DATABASE_URL, provisioned: false }
  }
  const dbName = process.env.PERF_DB_NAME ?? "pp_perf_bench"
  const infra = await server(root, true)
  const admin = adminPool(infra.port)
  try {
    await admin.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [dbName]
    )
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`)
    await admin.query(`CREATE DATABASE "${dbName}" TEMPLATE template0`)
  } finally {
    await admin.end()
  }
  return {
    url: `postgres://pp_agent_admin:projectproject_agent_local@127.0.0.1:${infra.port}/${dbName}`,
    provisioned: true
  }
}

const makeBody = (
  ticketId: string,
  title: string,
  vocabA: string,
  vocabB: string,
  sizeKind: number,
  mentionUserId: string
) => {
  const intro = `# ${title}\n\nInvestigating **${vocabA}** and **${vocabB}** behavior for ${ticketId}. cc [@member](mention:user/${mentionUserId}).\n\n## Acceptance Criteria\n- [x] Reproduce under steady load\n- [ ] Measure p99 latency impact\n- [ ] Verify contract compatibility\n`
  if (sizeKind === 0) return intro
  const paragraph = `\n### Notes on ${vocabA} (${ticketId})\nThe ${vocabB} subsystem interacts with ${vocabA} when requests fan out concurrently across multiple projects and sprints. Ensure indexes and query plans stay predictable under sustained arrival rates.\n`
  const repeat = sizeKind === 1 ? 4 : 14
  return intro + paragraph.repeat(repeat)
}

const chunkedInsert = async <T>(
  rows: ReadonlyArray<T>,
  chunkSize: number,
  insertFn: (chunk: ReadonlyArray<T>) => Promise<void>
) => {
  for (let i = 0; i < rows.length; i += chunkSize) {
    await insertFn(rows.slice(i, i + chunkSize))
  }
}

export const seedPerfFixture = async (
  options?: Readonly<{
    root?: string
    projectsDir?: string
    manifestPath?: string
  }>
) => {
  const root = options?.root ?? path.resolve(import.meta.dir, "../../../..")
  const projectsDir =
    options?.projectsDir ??
    process.env.PERF_PROJECTS_DIR ??
    path.join(root, ".agent.local", "perf-projects")
  const manifestPath =
    options?.manifestPath ??
    process.env.PERF_MANIFEST_PATH ??
    path.join(root, ".agent.local", "perf", "manifest.json")

  const { url } = await resolveDatabaseUrl(root)
  const pool = new Pool({ connectionString: url, max: 8 })
  const db = drizzle({ client: pool })

  try {
    await migrate(db, {
      migrationsFolder: path.join(root, "packages/db/src/migrations")
    })

    await rm(projectsDir, { recursive: true, force: true })
    await mkdir(projectsDir, { recursive: true })
    await mkdir(path.dirname(manifestPath), { recursive: true })

    const rand = createPrng(20261221)

    await db.insert(organization).values([
      {
        id: "perf-org-acme",
        name: "Acme Engineering",
        slug: "acme",
        createdAt: new Date(BASE_TIME - 180 * DAY_MS)
      },
      {
        id: "perf-org-beta",
        name: "Beta Labs",
        slug: "beta",
        createdAt: new Date(BASE_TIME - 90 * DAY_MS)
      }
    ])

    await db.insert(user).values(
      USER_SPECS.map((u, idx) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        emailVerified: true,
        username: u.username,
        lastActiveOrganizationId: "perf-org-acme",
        createdAt: new Date(BASE_TIME - (150 - idx * 5) * DAY_MS),
        updatedAt: new Date(BASE_TIME - (150 - idx * 5) * DAY_MS)
      }))
    )

    await db.insert(userSettings).values(
      USER_SPECS.map((u) => ({
        userId: u.id,
        editorPreference: defaultEditorPreference,
        chipColors: defaultChipColors,
        createdAt: new Date(BASE_TIME - 60 * DAY_MS),
        updatedAt: new Date(BASE_TIME - 10 * DAY_MS)
      }))
    )

    await db.insert(account).values(
      USER_SPECS.slice(0, 6).map((u) => ({
        id: `acc-${u.id}-gh`,
        accountId: `gh-${u.username}`,
        providerId: "github",
        userId: u.id,
        createdAt: new Date(BASE_TIME - 100 * DAY_MS),
        updatedAt: new Date(BASE_TIME - 100 * DAY_MS)
      }))
    )

    await db.insert(member).values(
      USER_SPECS.flatMap((u) => {
        const rows = [
          {
            id: `mem-${u.id}-acme`,
            organizationId: "perf-org-acme",
            userId: u.id,
            role: u.acmeRole,
            createdAt: new Date(BASE_TIME - 120 * DAY_MS)
          }
        ]
        if (u.betaRole) {
          rows.push({
            id: `mem-${u.id}-beta`,
            organizationId: "perf-org-beta",
            userId: u.id,
            role: u.betaRole,
            createdAt: new Date(BASE_TIME - 80 * DAY_MS)
          })
        }
        return rows
      })
    )

    const statusSlugs = BASELINE_STATUS_SEED.map((s) => s.slug)
    const statusOrderKeys = makeOrderKeys(BASELINE_STATUS_SEED.length)

    const manifestProjects: Array<{
      slug: string
      key: string
      ticketIds: ReadonlyArray<string>
      commentedTicketIds: ReadonlyArray<string>
      sprintIds: ReadonlyArray<string>
      activeSprintId: string | null
      epicIds: ReadonlyArray<string>
      devAccessible: boolean
    }> = []

    const fileWrites: Array<readonly [string, string]> = []
    let activitySeqCounter = 1
    let inboxCounter = 1

    for (const [projIdx, proj] of PROJECT_SPECS.entries()) {
      const projCreatedAt = new Date(BASE_TIME - (120 - projIdx * 10) * DAY_MS)
      await db.insert(projectIndex).values({
        id: proj.id,
        slug: proj.slug,
        organizationId: proj.orgId,
        key: proj.key,
        name: proj.name,
        icon: proj.icon,
        color: proj.color,
        estimation: proj.estimation,
        nextTicketNumber: proj.ticketCount + 1,
        ticketTypesMigrated: true,
        createdBy: "perf-pm",
        createdAt: projCreatedAt,
        publishedAt: projCreatedAt
      })

      await db.insert(projectKey).values({
        organizationId: proj.orgId,
        key: proj.key,
        projectId: proj.id,
        current: true
      })

      const projectMembersRows: Array<typeof projectMember.$inferInsert> = [
        {
          projectId: proj.id,
          organizationId: proj.orgId,
          userId: "perf-pm",
          roleId: "pm",
          createdAt: projCreatedAt
        }
      ]
      if (proj.devRole !== null) {
        projectMembersRows.push({
          projectId: proj.id,
          organizationId: proj.orgId,
          userId: "perf-dev",
          roleId: proj.devRole,
          createdAt: projCreatedAt
        })
      }
      if (proj.orgId === "perf-org-acme" && proj.slug !== "secret") {
        for (const uid of TEAM_USER_IDS) {
          if (uid === "perf-pm" || uid === "perf-dev") continue
          projectMembersRows.push({
            projectId: proj.id,
            organizationId: proj.orgId,
            userId: uid,
            roleId: "developer",
            createdAt: projCreatedAt
          })
        }
      }
      await db.insert(projectMember).values(projectMembersRows)
      const memberUserIds = new Set(projectMembersRows.map((m) => m.userId))

      await db.insert(projectStatus).values(
        BASELINE_STATUS_SEED.map((s, idx) => ({
          projectId: proj.id,
          slug: s.slug,
          label: s.label,
          icon: s.icon,
          color: s.color,
          phase: s.phase,
          orderKey: statusOrderKeys[idx],
          createdBy: "perf-pm",
          createdAt: projCreatedAt
        }))
      )

      const projTags = TAG_NAMES.slice(
        0,
        Math.min(TAG_NAMES.length, 4 + (3 - Math.min(projIdx, 3)) * 2)
      )
      await db.insert(projectTag).values(
        projTags.map((name, idx) => ({
          projectId: proj.id,
          name,
          color: TAG_COLORS[idx % TAG_COLORS.length],
          createdBy: "perf-pm",
          createdAt: projCreatedAt
        }))
      )

      const projDir = path.join(
        projectsDir,
        "orgs",
        proj.orgSlug,
        "projects",
        proj.slug
      )
      await mkdir(path.join(projDir, "tickets"), { recursive: true })
      await mkdir(path.join(projDir, "groups"), { recursive: true })
      await mkdir(path.join(projDir, "views"), { recursive: true })
      await mkdir(path.join(projDir, "docs"), { recursive: true })

      fileWrites.push([
        path.join(projDir, "project.md"),
        markdownFileContent(
          {
            org: proj.orgSlug,
            slug: proj.slug,
            key: proj.key,
            name: proj.name,
            icon: proj.icon,
            color: proj.color,
            estimation: proj.estimation,
            createdBy: "perf-pm",
            createdAt: projCreatedAt.toISOString()
          },
          `# ${proj.name}\n\nBenchmark project ${proj.name} (${proj.key}).\n`
        )
      ])

      const sprintIds: Array<string> = []
      const activeSprintIdx = Math.max(0, Math.floor(proj.sprintCount / 2))
      for (let s = 1; s <= proj.sprintCount; s++) {
        const gid = `G-${s}`
        sprintIds.push(gid)
        const isCompleted = s - 1 < activeSprintIdx
        const offsetWeeks = s - 1 - activeSprintIdx
        const startsAt = new Date(
          BASE_TIME + offsetWeeks * 14 * DAY_MS - 3 * DAY_MS
        )
        const endsAt = new Date(startsAt.getTime() + 14 * DAY_MS)
        const completedAt = isCompleted
          ? new Date(endsAt.getTime() - HOUR_MS)
          : null
        fileWrites.push([
          path.join(projDir, "groups", `${gid}.md`),
          markdownFileContent(
            {
              id: gid,
              name: `Sprint ${s}`,
              kind: "sprint",
              color: TAG_COLORS[s % TAG_COLORS.length],
              startsAt: startsAt.toISOString(),
              endsAt: endsAt.toISOString(),
              completedAt: completedAt ? completedAt.toISOString() : null,
              createdBy: "perf-pm",
              createdAt: new Date(
                startsAt.getTime() - 7 * DAY_MS
              ).toISOString(),
              updatedAt: new Date(startsAt.getTime() - 7 * DAY_MS).toISOString()
            },
            `Sprint ${s} goals for ${proj.name}.\n`
          )
        ])
      }

      const viewKeys = [
        "my-sprint",
        "high-priority",
        "unassigned-bugs"
      ] as const
      const viewOrderKeys = makeOrderKeys(viewKeys.length)
      for (const [vIdx, vKey] of viewKeys.entries()) {
        fileWrites.push([
          path.join(projDir, "views", `${vKey}.md`),
          markdownFileContent(
            {
              name: vKey.replaceAll("-", " "),
              icon: null,
              color: null,
              order: viewOrderKeys[vIdx],
              opens: vIdx === 0 ? "current-sprint" : "backlog",
              layout: "list",
              ...(vIdx === 0 ? {} : { grouping: "status" }),
              filter:
                vIdx === 1
                  ? { priority: ["high"] }
                  : vIdx === 2
                    ? { type: ["bug"] }
                    : { assignee: ["mine"] },
              sort: { key: "manual", dir: "asc" }
            },
            `Shared view ${vKey}.\n`
          )
        ])
      }

      const docRows: Array<typeof docIndex.$inferInsert> = []
      for (let d = 1; d <= 6; d++) {
        const docId = `d${projIdx}${String(d).padStart(6, "0")}`
        const docTitle = `Guide ${d} for ${proj.name}`
        const docPath = `guide-${d}.md`
        docRows.push({
          projectId: proj.id,
          docId,
          parentId: null,
          title: docTitle,
          path: docPath,
          updatedAt: new Date(BASE_TIME - d * DAY_MS),
          pinned: d === 1
        })
        fileWrites.push([
          path.join(projDir, "docs", docPath),
          markdownFileContent(
            {
              id: docId,
              title: docTitle,
              createdBy: "perf-pm",
              createdAt: projCreatedAt.toISOString(),
              updatedAt: new Date(BASE_TIME - d * DAY_MS).toISOString()
            },
            `# ${docTitle}\n\nArchitecture notes covering ${SEARCH_VOCAB[(d + projIdx) % SEARCH_VOCAB.length]} and ${SEARCH_VOCAB[(d + projIdx + 3) % SEARCH_VOCAB.length]}.\n`
          )
        ])
      }
      await db.insert(docIndex).values(docRows)

      const ranks = makeOrderKeys(proj.ticketCount)
      const ticketRows: Array<typeof ticketIndex.$inferInsert> = []
      const relationRows: Array<typeof ticketRelationIndex.$inferInsert> = []
      const commentRows: Array<typeof commentIndex.$inferInsert> = []
      const activityRows: Array<typeof ticketActivity.$inferInsert> = []
      const subscriptionRows: Array<typeof ticketSubscription.$inferInsert> = []
      const inboxRows: Array<typeof inboxEntry.$inferInsert> = []

      const epicIds: Array<string> = []
      const allTicketIds: Array<string> = []
      const commentedTicketIds: Array<string> = []
      const activeSprintId = sprintIds[activeSprintIdx] ?? null

      for (let i = 1; i <= proj.ticketCount; i++) {
        const ticketId = `${proj.key}-${i}`
        allTicketIds.push(ticketId)
        const isEpicTicket = i <= proj.epicCount
        if (isEpicTicket) epicIds.push(ticketId)

        const vocabA = SEARCH_VOCAB[(i + projIdx * 3) % SEARCH_VOCAB.length]
        const vocabB = SEARCH_VOCAB[(i * 7 + projIdx) % SEARCH_VOCAB.length]
        const action = TITLE_ACTIONS[i % TITLE_ACTIONS.length]
        const subject =
          TITLE_SUBJECTS[(i * 3 + projIdx) % TITLE_SUBJECTS.length]
        const title = isEpicTicket
          ? `Epic: ${subject} (${vocabA})`
          : `${action} ${subject} for ${vocabA}`

        const statusRoll = rand()
        const status = statusSlugs[Math.floor(statusRoll * statusSlugs.length)]

        const type = isEpicTicket ? ("epic" as const) : TYPES[i % TYPES.length]!
        const priority = PRIORITIES[i % PRIORITIES.length]
        const archivedAt =
          !isEpicTicket &&
          i > proj.ticketCount - Math.floor(proj.ticketCount * 0.08)
            ? new Date(BASE_TIME - (i % 20) * DAY_MS)
            : null

        const parent =
          !isEpicTicket && i % 5 === 0 && epicIds.length > 0
            ? epicIds[i % epicIds.length]
            : null

        let sprintId: string | null = null
        if (!isEpicTicket && archivedAt === null && sprintIds.length > 0) {
          const sRoll = rand()
          if (sRoll < 0.28) {
            sprintId = activeSprintId
          } else if (sRoll < 0.55) {
            sprintId = sprintIds[i % sprintIds.length]!
          }
        }

        const assignees: Array<string> = []
        if (i % 4 === 0) assignees.push("perf-pm")
        if (proj.devRole !== null && i % 5 === 1) assignees.push("perf-dev")
        if (assignees.length === 0 && i % 3 !== 0) {
          assignees.push(TEAM_USER_IDS[i % TEAM_USER_IDS.length])
        }

        const tagCount = i % 3
        const tags: Array<string> = []
        for (let t = 0; t < tagCount; t++) {
          const candidate = projTags[(i + t * 3) % projTags.length]
          if (!tags.includes(candidate)) tags.push(candidate)
        }

        const estimateValue =
          proj.estimation === "points" && !isEpicTicket && i % 2 === 0
            ? POINTS[i % POINTS.length]
            : null
        const estimateUnit = estimateValue !== null ? ("points" as const) : null

        const createdBy = TEAM_USER_IDS[(i + projIdx) % TEAM_USER_IDS.length]
        const updatedBy =
          TEAM_USER_IDS[(i + projIdx + 2) % TEAM_USER_IDS.length]
        const createdAt = new Date(
          BASE_TIME - (90 - (i % 85)) * DAY_MS - (i % 24) * HOUR_MS
        )
        const updatedAt = new Date(
          createdAt.getTime() + ((i * 7) % 120) * HOUR_MS
        )

        const blockedBy: Array<string> = []
        const relatedTo: Array<string> = []
        if (!isEpicTicket && i > 12 && i % 9 === 0) {
          const blockerId = `${proj.key}-${i - 3}`
          blockedBy.push(blockerId)
          relationRows.push({
            projectId: proj.id,
            fromTicketId: ticketId,
            toTicketId: blockerId,
            kind: "blocked_by"
          })
        }
        if (!isEpicTicket && i > 15 && i % 11 === 0) {
          const relId = `${proj.key}-${i - 5}`
          relatedTo.push(relId)
          relationRows.push({
            projectId: proj.id,
            fromTicketId: ticketId,
            toTicketId: relId,
            kind: "related"
          })
        }

        const commentBlocks: Array<CommentBlock> = []
        const hasComments = i % 5 < 2
        if (hasComments) {
          commentedTicketIds.push(ticketId)
          const commentCount = 1 + (i % 4)
          for (let c = 0; c < commentCount; c++) {
            const commentId = `c_${proj.key.toLowerCase()}_${i}_${c}`
            const authorId =
              c === 0 && i % 4 === 0
                ? "perf-pm"
                : proj.devRole !== null && c === 1
                  ? "perf-dev"
                  : TEAM_USER_IDS[(i + c) % TEAM_USER_IDS.length]
            const commentCreatedAt = new Date(
              createdAt.getTime() + (c + 1) * 2 * HOUR_MS
            )
            const mentioned = c === 0 ? "perf-pm" : "perf-dev"
            const body = `Comment ${c + 1} on ${ticketId}: checked ${vocabA} and ${vocabB} with [@${mentioned}](mention:user/${mentioned}).`
            commentBlocks.push({
              id: commentId,
              author: { kind: "user", userId: authorId },
              origin: "native",
              createdAt: commentCreatedAt,
              editedAt: null,
              body
            })
            commentRows.push({
              id: commentId,
              projectId: proj.id,
              ticketId,
              origin: "native",
              authorKind: "user",
              authorId,
              createdAt: commentCreatedAt
            })
          }
        }

        const actCount = 2 + (i % 4)
        for (let a = 0; a < actCount; a++) {
          const actorUserId =
            a === 0
              ? "perf-pm"
              : proj.devRole !== null && a === 1
                ? "perf-dev"
                : TEAM_USER_IDS[(i + a) % TEAM_USER_IDS.length]
          const occurredAt = new Date(createdAt.getTime() + (a + 1) * HOUR_MS)
          const change: TicketActivityChangeEncoded =
            a % 3 === 0
              ? { kind: "status_changed", from: statusSlugs[0], to: status }
              : a % 3 === 1
                ? {
                    kind: "assignees_changed",
                    added: assignees.length > 0 ? [assignees[0]] : [],
                    removed: []
                  }
                : { kind: "priority_changed", from: "low", to: priority }
          activityRows.push({
            id: deterministicUuid(200 + projIdx, activitySeqCounter++),
            projectId: proj.id,
            ticketId,
            occurredAt,
            actorKind: "user",
            actorUserId,
            change
          })
        }

        const subUsers = new Set<string>(["perf-pm"])
        if (proj.devRole !== null && i % 2 === 0) subUsers.add("perf-dev")
        for (const a of assignees) {
          if (memberUserIds.has(a)) subUsers.add(a)
        }
        for (const uid of subUsers) {
          subscriptionRows.push({
            projectId: proj.id,
            ticketId,
            userId: uid,
            subscribed: true,
            updatedAt
          })
        }

        if (proj.orgId === "perf-org-acme" && i <= 18 && archivedAt === null) {
          const commentId = commentBlocks[0]?.id ?? null
          const isMention = commentId !== null && i % 2 === 0
          const event: InboxEventEncoded = isMention
            ? { kind: "mentioned", commentId }
            : { kind: "assigned" }
          inboxRows.push({
            id: deterministicUuid(300 + projIdx, inboxCounter++),
            projectId: proj.id,
            ticketId,
            userId: "perf-pm",
            key: isMention ? `mention:thread:${commentId}` : "assigned",
            kind: isMention ? "mentioned" : "assigned",
            state: i <= 10 ? "unread" : "read",
            revision: 1,
            readRevision: i <= 10 ? 0 : 1,
            eventCount: i <= 10 ? 1 : 0,
            latest: event,
            latestAt: updatedAt,
            commentId: isMention ? commentId : null,
            actorKind: "user",
            actorUserId: "perf-u1",
            createdAt: updatedAt
          })
          if (proj.devRole !== null && i <= 12) {
            inboxRows.push({
              id: deterministicUuid(400 + projIdx, inboxCounter++),
              projectId: proj.id,
              ticketId,
              userId: "perf-dev",
              key: isMention ? `mention:thread:${commentId}` : "assigned",
              kind: isMention ? "mentioned" : "assigned",
              state: i <= 6 ? "unread" : "read",
              revision: 1,
              readRevision: i <= 6 ? 0 : 1,
              eventCount: i <= 6 ? 1 : 0,
              latest: event,
              latestAt: updatedAt,
              commentId: isMention ? commentId : null,
              actorKind: "user",
              actorUserId: "perf-pm",
              createdAt: updatedAt
            })
          }
        }

        ticketRows.push({
          organizationId: proj.orgId,
          projectId: proj.id,
          ticketId,
          title,
          status,
          type: type === null ? null : TypeKey.make(type),
          priority,
          rank: ranks[i - 1],
          estimateUnit,
          estimateValue,
          tags,
          assignees,
          parent,
          sprintId,
          archivedAt,
          createdBy,
          createdAt,
          updatedAt
        })

        const frontmatter: Record<string, unknown> = {
          id: ticketId,
          title,
          status,
          type: type === null ? null : TypeKey.make(type),
          priority,
          rank: ranks[i - 1],
          tags,
          assignees,
          createdBy,
          createdAt: createdAt.toISOString(),
          updatedBy,
          updatedAt: updatedAt.toISOString()
        }
        if (estimateValue !== null) frontmatter.estimate = estimateValue
        if (parent !== null) frontmatter.parent = parent
        if (sprintId !== null) frontmatter.sprint = sprintId
        if (archivedAt !== null)
          frontmatter.archivedAt = archivedAt.toISOString()
        if (blockedBy.length > 0) frontmatter.blockedBy = blockedBy
        if (relatedTo.length > 0) frontmatter.relatedTo = relatedTo

        const sizeKind = i % 20 === 0 ? 2 : i % 4 === 0 ? 1 : 0
        const description = makeBody(
          ticketId,
          title,
          vocabA,
          vocabB,
          sizeKind,
          "perf-pm"
        )
        const commentsRegion =
          commentBlocks.length > 0 ? serializeCommentsRegion(commentBlocks) : ""
        fileWrites.push([
          path.join(projDir, "tickets", `${ticketId}.md`),
          markdownFileContent(
            frontmatter,
            ticketFileBody(description, commentsRegion)
          )
        ])
      }

      await chunkedInsert(ticketRows, 200, async (chunk) => {
        await db.insert(ticketIndex).values([...chunk])
      })
      await chunkedInsert(relationRows, 200, async (chunk) => {
        await db.insert(ticketRelationIndex).values([...chunk])
      })
      await chunkedInsert(commentRows, 200, async (chunk) => {
        await db.insert(commentIndex).values([...chunk])
      })
      await chunkedInsert(activityRows, 300, async (chunk) => {
        await db.insert(ticketActivity).values([...chunk])
      })
      await chunkedInsert(subscriptionRows, 300, async (chunk) => {
        await db.insert(ticketSubscription).values([...chunk])
      })
      await chunkedInsert(inboxRows, 200, async (chunk) => {
        await db.insert(inboxEntry).values([...chunk])
      })

      if (proj.orgId === "perf-org-acme") {
        const pinKeys = makeOrderKeys(5)
        const pmPins: Array<typeof sidebarPin.$inferInsert> = [
          {
            userId: "perf-pm",
            organizationId: proj.orgId,
            projectId: proj.id,
            kind: "ticket",
            ref: `${proj.key}-10`,
            orderKey: pinKeys[0],
            createdAt: projCreatedAt
          },
          {
            userId: "perf-pm",
            organizationId: proj.orgId,
            projectId: proj.id,
            kind: "ticket",
            ref: `${proj.key}-20`,
            orderKey: pinKeys[1],
            createdAt: projCreatedAt
          },
          {
            userId: "perf-pm",
            organizationId: proj.orgId,
            projectId: proj.id,
            kind: "sprint",
            ref: activeSprintId ?? "G-1",
            orderKey: pinKeys[2],
            createdAt: projCreatedAt
          },
          {
            userId: "perf-pm",
            organizationId: proj.orgId,
            projectId: proj.id,
            kind: "view",
            ref: "my-sprint",
            orderKey: pinKeys[3],
            createdAt: projCreatedAt
          },
          {
            userId: "perf-pm",
            organizationId: proj.orgId,
            projectId: proj.id,
            kind: "doc",
            ref: `d${projIdx}000001`,
            orderKey: pinKeys[4],
            createdAt: projCreatedAt
          }
        ]
        await db.insert(sidebarPin).values(pmPins)
        if (proj.devRole !== null) {
          await db
            .insert(sidebarPin)
            .values(
              pmPins.slice(0, 4).map((p) => ({ ...p, userId: "perf-dev" }))
            )
        }
      }

      if (proj.orgId === "perf-org-acme") {
        manifestProjects.push({
          slug: proj.slug,
          key: proj.key,
          ticketIds: allTicketIds,
          commentedTicketIds,
          sprintIds,
          activeSprintId,
          epicIds,
          devAccessible: proj.devRole !== null
        })
      }
    }

    const writeBatchSize = 64
    for (let i = 0; i < fileWrites.length; i += writeBatchSize) {
      await Promise.all(
        fileWrites
          .slice(i, i + writeBatchSize)
          .map(([filePath, content]) => writeFile(filePath, content, "utf8"))
      )
    }

    await pool.query("VACUUM ANALYZE")

    const manifest = {
      orgSlug: "acme",
      secondaryOrgSlug: "beta",
      users: {
        pm: { id: "perf-pm", email: "pm@perf.test" },
        dev: { id: "perf-dev", email: "dev@perf.test" }
      },
      searchTerms: [...SEARCH_VOCAB],
      projects: manifestProjects,
      databaseUrl: url,
      projectsDir
    }
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8")
    return manifest
  } finally {
    await pool.end()
  }
}

if (import.meta.main) {
  const started = performance.now()
  const manifest = await seedPerfFixture()
  const totalTickets = manifest.projects.reduce(
    (sum, p) => sum + p.ticketIds.length,
    0
  )
  process.stdout.write(
    `Seeded perf fixture (${totalTickets} acme tickets across ${manifest.projects.length} projects) in ${Math.round(performance.now() - started)}ms\n`
  )
}
