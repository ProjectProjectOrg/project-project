import { Db } from "@pp/db"
import {
  organizationGithubIntegration,
  projectGithubRepository,
  projectIntegrationLink
} from "@pp/db/schema"
import { GitHub } from "@pp/integration-github/GitHub"
import * as Access from "@pp/server-core/access/Access"
import type { CurrentUser, NotFound } from "@pp/shared"
import { and, eq, sql } from "drizzle-orm"
import * as Cache from "effect/Cache"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"

// Favicons are small; anything bigger isn't one.
const MAX_ICON_BYTES = 256 * 1024

const CONTENT_TYPES = new Map([
  ["svg", "image/svg+xml"],
  ["png", "image/png"],
  ["ico", "image/x-icon"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["avif", "image/avif"]
])

const REPOSITORY = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/

/** The image type for a favicon path, or null when it isn't one we serve. */
export const iconContentType = (path: string) => {
  if (
    path.length > 1024 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null
  }
  const extension = path.split(".").at(-1)?.toLowerCase() ?? ""
  return CONTENT_TYPES.get(extension) ?? null
}

/** `owner/name`, or null. */
export const parseRepository = (repo: string) => {
  const match = REPOSITORY.exec(repo)
  return match === null ? null : { owner: match[1] ?? "", name: match[2] ?? "" }
}

export type ProjectIcon = Readonly<{ bytes: Uint8Array; contentType: string }>

export class T3CodeProjectIcons extends Context.Service<
  T3CodeProjectIcons,
  Readonly<{
    /**
     * A T3 Code project's favicon, read from its GitHub repository when the
     * organization connected that repository. T3 Code only names the file;
     * its image is served on the member's own machine. Null when there's
     * no such repository or file.
     */
    icon: (
      orgSlug: string,
      repo: string,
      path: string
    ) => Effect.Effect<ProjectIcon | null, NotFound, CurrentUser>
  }>
>()("@pp/backend/t3code/ProjectIcons/T3CodeProjectIcons") {}

type IconKey = Readonly<{
  installationId: string
  owner: string
  name: string
  path: string
}>

const make = Effect.gen(function* () {
  const db = yield* Db
  const github = yield* GitHub
  const access = yield* Access.Access

  // One read per file serves everyone in the organization for a while; a
  // missing file is asked again sooner, and a failure soon.
  const files = yield* Cache.makeWith(
    (key: IconKey) =>
      github.readInstallationFile(
        key.installationId,
        key.owner,
        key.name,
        key.path,
        MAX_ICON_BYTES
      ),
    {
      capacity: 2000,
      timeToLive: (exit) =>
        Exit.isFailure(exit)
          ? Duration.minutes(1)
          : exit.value === null
            ? Duration.hours(1)
            : Duration.hours(12)
    }
  )

  const installationFor = Effect.fn("T3CodeProjectIcons.installationFor")(
    function* (organizationId: string, owner: string, name: string) {
      const [row] = yield* db
        .select({
          installationId: organizationGithubIntegration.installationId
        })
        .from(projectGithubRepository)
        .innerJoin(
          projectIntegrationLink,
          eq(
            projectIntegrationLink.id,
            projectGithubRepository.projectIntegrationLinkId
          )
        )
        .innerJoin(
          organizationGithubIntegration,
          eq(
            organizationGithubIntegration.organizationIntegrationId,
            projectIntegrationLink.organizationIntegrationId
          )
        )
        .where(
          and(
            eq(projectGithubRepository.organizationId, organizationId),
            eq(projectGithubRepository.status, "active"),
            eq(projectIntegrationLink.status, "active"),
            sql`lower(${projectGithubRepository.repoOwner}) = lower(${owner})`,
            sql`lower(${projectGithubRepository.repoName}) = lower(${name})`
          )
        )
        .limit(1)
        .pipe(Effect.orDie)
      return row?.installationId ?? null
    }
  )

  const icon = Effect.fn("T3CodeProjectIcons.icon")(function* (
    orgSlug: string,
    repo: string,
    path: string
  ) {
    const scope = yield* access.org(orgSlug)
    const repository = parseRepository(repo)
    const contentType = iconContentType(path)
    if (repository === null || contentType === null) return null
    const installationId = yield* installationFor(
      scope.organizationId,
      repository.owner,
      repository.name
    )
    if (installationId === null) return null
    // Effect compares plain objects by value, so the same file is one entry.
    const key: IconKey = {
      installationId,
      owner: repository.owner.toLowerCase(),
      name: repository.name.toLowerCase(),
      path
    }
    const bytes = yield* Cache.get(files, key).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("t3code project icon read failed", cause).pipe(
          Effect.as(null)
        )
      )
    )
    return bytes === null ? null : { bytes, contentType }
  })

  return T3CodeProjectIcons.of({ icon })
})

export const layer = Layer.effect(T3CodeProjectIcons, make)
