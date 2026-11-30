import { Db } from "@pp/db"
import {
  githubInstallationBudget,
  organizationGithubIntegration
} from "@pp/db/schema"
import { and, gt, inArray } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export const USER_RESERVE = 0.2
const WEBHOOK_WINDOW = Duration.hours(24)

export type BackgroundBudget = Readonly<{
  allowed: boolean
  retryAt: Date | null
}>

export const backgroundBudget = (
  now: Date,
  budgets: ReadonlyArray<
    Readonly<{ limit: number; remaining: number; resetAt: Date }>
  >
) => {
  const exhausted = budgets.filter(
    (budget) =>
      budget.resetAt.getTime() > now.getTime() &&
      budget.remaining <= budget.limit * USER_RESERVE
  )
  return {
    allowed: exhausted.length === 0,
    retryAt:
      exhausted.length === 0
        ? null
        : DateTime.toDate(
            DateTime.makeUnsafe(
              Math.max(...exhausted.map((budget) => budget.resetAt.getTime()))
            )
          )
  } satisfies BackgroundBudget
}

export class InstallationLimits extends Context.Service<
  InstallationLimits,
  Readonly<{
    background: (
      installationIds: ReadonlyArray<string>
    ) => Effect.Effect<BackgroundBudget>
    webhooksArriving: (
      installationIds: ReadonlyArray<string>
    ) => Effect.Effect<boolean>
  }>
>()("@pp/server-core/github/InstallationLimits") {}

const make = Effect.gen(function* () {
  const db = yield* Db

  const background = Effect.fn("InstallationLimits.background")(function* (
    installationIds: ReadonlyArray<string>
  ) {
    if (installationIds.length === 0) return { allowed: true, retryAt: null }
    const now = yield* DateTime.nowAsDate
    const budgets = yield* db
      .select()
      .from(githubInstallationBudget)
      .where(
        inArray(githubInstallationBudget.installationId, [
          ...new Set(installationIds)
        ])
      )
      .pipe(Effect.orDie)
    return backgroundBudget(now, budgets)
  })

  const webhooksArriving = Effect.fn("InstallationLimits.webhooksArriving")(
    function* (installationIds: ReadonlyArray<string>) {
      if (installationIds.length === 0) return false
      const since = DateTime.toDate(
        DateTime.subtractDuration(yield* DateTime.now, WEBHOOK_WINDOW)
      )
      const rows = yield* db
        .select({ id: organizationGithubIntegration.installationId })
        .from(organizationGithubIntegration)
        .where(
          and(
            inArray(organizationGithubIntegration.installationId, [
              ...new Set(installationIds)
            ]),
            gt(organizationGithubIntegration.lastWebhookAt, since)
          )
        )
        .limit(1)
        .pipe(Effect.orDie)
      return rows.length > 0
    }
  )

  return InstallationLimits.of({ background, webhooksArriving })
})

export const layer = Layer.effect(InstallationLimits, make)
