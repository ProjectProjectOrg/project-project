// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdir, readFile, writeFile } from "node:fs/promises"
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { dirname, join } from "node:path"

import { TicketActivityRecoveryLive } from "@pp/core/activity/TicketActivityRecoveryLive"
import { reapAttachments } from "@pp/core/attachments/AttachmentReaperLive"
import { rebuildAllDocIndexes } from "@pp/core/docs/Docs"
import { FeedbackDelivery } from "@pp/core/feedback/FeedbackDelivery"
import { sweep } from "@pp/core/git/GitStateSweep"
import { SprintMigrationLive } from "@pp/core/groups/SprintMigration"
import { LibraryMigration } from "@pp/core/library/LibraryMigration"
import { ProjectImports } from "@pp/core/projects/ProjectImports"
import { reconcileTicketIndexOnBoot } from "@pp/core/tickets/TicketIndexReconcilerLive"
import { TicketRankBackfillLive } from "@pp/core/tickets/TicketRankBackfill"
import { Db } from "@pp/db"
import { projectIntegrationEvent, slackNotification } from "@pp/db/schema"
import { EverhourEvents } from "@pp/integration-everhour/Events"
import { EverhourIntegrations } from "@pp/integration-everhour/Integrations"
import * as CleanupWorkflow from "@pp/integration-jira/CleanupWorkflow"
import {
  runJiraMigrationRetention,
  runJiraMigrationWatchdog
} from "@pp/integration-jira/Retention"
import { SlackRuntimeLive } from "@pp/integration-slack/Runtime"
import { isNull } from "drizzle-orm"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schedule from "effect/Schedule"

import { attachment } from "./endpointCases"
import type { Case } from "./fire"
import type { App } from "./harness"
import {
  everhourProject,
  gitHubRepo,
  jiraScanned,
  slackProject,
  uploadImport
} from "./integrationCases"
import type { World } from "./world"

type Services =
  Parameters<App["run"]>[0] extends Effect.Effect<infer _A, infer _E, infer R>
    ? R
    : never

const runLive = <E>(live: Layer.Layer<never, E, Services>) =>
  Effect.gen(function* () {
    yield* Layer.buildWithMemoMap(
      live,
      Layer.makeMemoMapUnsafe(),
      yield* Effect.scope
    )
  }).pipe(Effect.scoped)

const everhourPass = Effect.gen(function* () {
  yield* (yield* EverhourEvents).enqueue()
  const integrations = yield* EverhourIntegrations
  yield* integrations.syncRequested()
  yield* integrations.requestStaleSyncs()
})

const libraryMigration = Effect.gen(function* () {
  const migration = yield* LibraryMigration
  yield* migration.migrateTemplates()
  yield* migration.migrateTicketTypes()
})

const slackPass = Effect.gen(function* () {
  const db = yield* Db
  yield* Layer.buildWithMemoMap(
    SlackRuntimeLive,
    Layer.makeMemoMapUnsafe(),
    yield* Effect.scope
  )
  const waiting = Effect.all([
    db
      .select({ id: projectIntegrationEvent.id })
      .from(projectIntegrationEvent)
      .where(isNull(projectIntegrationEvent.consumedAt)),
    db
      .select({ id: slackNotification.id })
      .from(slackNotification)
      .where(isNull(slackNotification.dispatchedAt))
  ])
  yield* waiting.pipe(
    Effect.repeat({
      schedule: Schedule.spaced("20 millis"),
      until: (queues) => queues.every((queue) => queue.length === 0)
    })
  )
}).pipe(Effect.scoped)

const job =
  <E>(
    work: Effect.Effect<void, E, Services>,
    prepare: (w: World) => Promise<void>
  ) =>
  async (w: World) => {
    await w.app.run(work)
    await prepare(w)
    return async () => {
      await w.app.run(work)
      return { status: 200, text: "", location: null }
    }
  }

const contentPath = (w: World, ...parts: ReadonlyArray<string>) =>
  join(w.app.files, "orgs", w.tag, ...parts)

const rewrite = async (path: string, change: (text: string) => string) =>
  writeFile(path, change(await readFile(path, "utf8")))

const projectFile = (w: World, ...parts: ReadonlyArray<string>) =>
  contentPath(w, "projects", "alpha", ...parts)

export const jobCases = {
  "job everhour runtime": job(everhourPass, async (w) => {
    await everhourProject(w)
    await w.ticket()
    await w.group()
  }),
  "job slack runtime": job(slackPass, async (w) => {
    await slackProject(w)
    await w.ticket()
  }),
  "job attachment reaper": job(reapAttachments, async (w) => {
    await attachment(w)
    await w.sql(
      "update attachment_index set created_at=now()-interval '30 days' where org_slug=$1",
      [w.tag]
    )
  }),
  "job git state sweep": job(sweep, async (w) => {
    await gitHubRepo(w)
    const id = await w.ticket()
    await w.post(`${w.project}/tickets/${id}/attach-branch`, {
      name: "feat/AL-1-work"
    })
    await w.sql(
      "update github_ticket_sync set next_check_at=now()-interval '1 day'"
    )
  }),
  "job feedback dispatcher": job(
    Effect.flatMap(FeedbackDelivery, (delivery) => delivery.sweep),
    async (w) => {
      await w.post(`${w.org}/feedback`, {
        kind: "bug",
        title: "Report",
        description: "Broken",
        route: "/",
        attachmentIds: []
      })
    }
  ),
  "job project import retention": job(
    Effect.flatMap(ProjectImports, (imports) => imports.expire()),
    async (w) => {
      await uploadImport(w)
      await w.sql(
        "update project_import set retained_until=now()-interval '1 day' where organization_id=$1",
        [w.tag]
      )
    }
  ),
  "job jira migration retention": job(
    Effect.flatMap(
      CleanupWorkflow.makeJiraCleanupCommands,
      runJiraMigrationRetention
    ),
    async (w) => {
      await jiraScanned(w)
      await w.sql(
        "update jira_migration set status='cancelled', retained_until=now()-interval '1 day' where organization_id=$1",
        [w.tag]
      )
    }
  ),
  "job jira migration watchdog": job(runJiraMigrationWatchdog, async (w) => {
    await jiraScanned(w)
    await w.sql(
      "update jira_migration set status='scanning', updated_at=now()-interval '2 hours' where organization_id=$1",
      [w.tag]
    )
  }),
  "job ticket activity recovery": job(
    runLive(TicketActivityRecoveryLive),
    async (w) => {
      await w.ticket()
      await w.sql(
        `insert into ticket_activity_outbox (batch_id,project_id,document_kind,document_id,content_hash,rows)
         select gen_random_uuid(), id, 'ticket', 'AL-1', 'stale', '[]'::jsonb from project_index where organization_id=$1`,
        [w.tag]
      )
    }
  ),
  "job ticket index reconciler": job(reconcileTicketIndexOnBoot, async (w) => {
    await w.ticket("Ticket", { assignees: [w.dev] })
    await w.sql("delete from ticket_index where organization_id=$1", [w.tag])
  }),
  "job doc index rebuild": job(rebuildAllDocIndexes, async (w) => {
    await w.doc()
    await w.sql("delete from doc_index where organization_id=$1", [w.tag])
  }),
  "job library migration": job(libraryMigration, async (w) => {
    const path = contentPath(w, "templates", "bug-report.md")
    await mkdir(dirname(path), { recursive: true })
    await writeFile(
      path,
      "---\nname: Bug report\nicon: Siren\ndescription: Bugs\npriority: high\ntags: []\n---\n\nBody\n"
    )
  }),
  "job sprint migration": job(runLive(SprintMigrationLive), async (w) => {
    const ticket = await w.ticket()
    const group = await w.group()
    await rewrite(projectFile(w, "groups", `${group}.md`), (text) =>
      text.replace("kind: sprint", `kind: sprint\ntickets:\n  - ${ticket}`)
    )
    await rewrite(projectFile(w, "tickets", `${ticket}.md`), (text) =>
      text.replace(/^sprint:.*\n/m, "")
    )
  }),
  "job ticket rank backfill": job(
    runLive(TicketRankBackfillLive),
    async (w) => {
      for (const id of [await w.ticket(), await w.ticket()])
        await rewrite(projectFile(w, "tickets", `${id}.md`), (text) =>
          text.replace(/^rank:.*\n/m, "")
        )
      await w.sql("update ticket_index set rank='' where organization_id=$1", [
        w.tag
      ])
    }
  )
} satisfies Readonly<Record<string, Case>>
