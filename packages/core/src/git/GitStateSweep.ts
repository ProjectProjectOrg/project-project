import { Effective, Project } from "@pp/access/roles"
import { ProjectScope } from "@pp/shared"
import * as Singleton from "effect/cluster/Singleton"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schedule from "effect/Schedule"

import * as GitSyncSchedule from "./GitSyncSchedule"
import * as GitTicketSchedule from "./GitTicketSchedule"
import * as TicketGitSync from "./TicketGitSync"

const TICKETS_PER_SWEEP = 200
const DISCOVERIES_PER_SWEEP = 25

const systemPermissions = Effective.roleOnProject("owner", null).pipe(
  Option.getOrElse(() => Project.projectStatement.role({}))
)

const systemScope = (project: GitSyncSchedule.DueProject) =>
  ({
    userId: "system",
    organizationId: project.organizationId,
    orgSlug: project.orgSlug,
    orgRole: "owner",
    projectId: project.projectId,
    slug: project.slug,
    role: null,
    permissions: systemPermissions
  }) satisfies ProjectScope["Service"]

const inProject = <A, E>(
  project: GitSyncSchedule.DueProject,
  message: string,
  effect: Effect.Effect<A, E, ProjectScope>
) =>
  effect.pipe(
    Effect.provideService(ProjectScope, systemScope(project)),
    Effect.catchCause((cause) =>
      Effect.logWarning(message, { projectId: project.projectId, cause })
    )
  )

export const sweep = Effect.gen(function* () {
  const tickets = yield* GitTicketSchedule.GitTicketSchedule
  const discoveries = yield* GitSyncSchedule.GitSyncSchedule
  const git = yield* TicketGitSync.TicketGitSync
  yield* Effect.forEach(
    yield* tickets.due(TICKETS_PER_SWEEP),
    (project) =>
      inProject(
        project,
        "Git state sweep could not refresh tickets",
        git
          .refreshDue(project.ticketIds)
          .pipe(
            Effect.tapCause(() =>
              DateTime.now.pipe(
                Effect.flatMap((now) =>
                  tickets.postpone(
                    project.projectId,
                    project.ticketIds,
                    DateTime.toDate(DateTime.add(now, { minutes: 5 }))
                  )
                )
              )
            )
          )
      ),
    { concurrency: 2, discard: true }
  )
  yield* Effect.forEach(
    yield* discoveries.due(DISCOVERIES_PER_SWEEP),
    (project) =>
      inProject(
        project,
        "Git state sweep could not discover branches",
        Effect.flatMap(DateTime.nowAsDate, (startedAt) =>
          git
            .discoverDue()
            .pipe(
              Effect.tapCause(() =>
                discoveries.recordFailure(project.projectId, startedAt)
              )
            )
        )
      ),
    { concurrency: 2, discard: true }
  )
}).pipe(Effect.withSpan("GitStateSweep.sweep"))

export const GitStateSweepLive = Singleton.make(
  "GitStateSweep",
  sweep.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Git state sweep failed", cause)
    ),
    Effect.repeat(Schedule.spaced("1 minute"))
  )
)
