import { Db } from "@pp/db"
import { githubInstallationBudget } from "@pp/db/schema"
import { sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as DateTime from "effect/DateTime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export type Budget = Readonly<{
  limit: number
  remaining: number
  resetAt: Date
}>

export class GitHubBudget extends Context.Service<
  GitHubBudget,
  Readonly<{
    record: (installationId: string, budget: Budget) => Effect.Effect<void>
  }>
>()("@pp/integration-github/GitHubBudget") {}

const make = Effect.gen(function* () {
  const db = yield* Db

  const record = Effect.fn("GitHubBudget.record")(function* (
    installationId: string,
    budget: Budget
  ) {
    const now = yield* DateTime.nowAsDate
    yield* db
      .insert(githubInstallationBudget)
      .values({ installationId, ...budget, updatedAt: now })
      .onConflictDoUpdate({
        target: githubInstallationBudget.installationId,
        set: {
          limit: sql`excluded.limit`,
          remaining: sql`case when excluded.reset_at = ${githubInstallationBudget.resetAt} then least(${githubInstallationBudget.remaining}, excluded.remaining) else excluded.remaining end`,
          resetAt: sql`excluded.reset_at`,
          updatedAt: sql`excluded.updated_at`
        },
        setWhere: sql`excluded.reset_at >= ${githubInstallationBudget.resetAt}`
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("GitHub budget could not be recorded", cause)
        )
      )
  })

  return GitHubBudget.of({ record })
})

export const layer = Layer.effect(GitHubBudget, make)

export const layerIgnore = Layer.succeed(
  GitHubBudget,
  GitHubBudget.of({ record: () => Effect.void })
)
