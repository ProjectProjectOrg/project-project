import { Tools } from "@pp/shared"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

import { callToolAs } from "../client/callTool"
import { CliFailure, ExitCode, usage } from "../CliFailure"
import { originOf } from "../servers/origin"
import { type SavedServer, ServerStore } from "../servers/ServerStore"
import { UpdateNotice } from "../update/UpdateNotice"
import type { Field } from "./fields"
import { root } from "./root"

export type Source = "flag" | "environment" | "default" | "only"

export type Sourced = Readonly<{ value: string; source: Source }>

export type Scope = Readonly<{
  org: Option.Option<Sourced>
  project: Option.Option<Sourced>
}>

const sourced = (value: string, source: Source) =>
  ({ value, source }) satisfies Sourced

const explicit = (flag: Option.Option<string>, variable: string) =>
  Option.match(flag, {
    onSome: (value) => Effect.succeedSome(sourced(value, "flag")),
    onNone: () =>
      Config.option(Config.String(variable)).pipe(
        Effect.map(
          Option.flatMap((value) =>
            value.trim() === ""
              ? Option.none()
              : Option.some(sourced(value.trim(), "environment"))
          )
        ),
        Effect.orElseSucceed(() => Option.none<Sourced>())
      )
  })

export const serverChoice = Effect.flatMap(root, (flags) =>
  explicit(flags.server, "PP_SERVER")
)

export const currentServer = Effect.gen(function* () {
  const chosen = yield* serverChoice
  const origin = Option.flatMap(chosen, (choice) => originOf(choice.value))
  if (Option.isSome(chosen) && Option.isNone(origin)) {
    return yield* usage(`"${chosen.value.value}" isn't a valid server address.`)
  }
  const server = yield* (yield* ServerStore).select(origin)
  yield* (yield* UpdateNotice).check(server.origin)
  return server
})

export type OrgChoice = Readonly<{ slug: string; name: string }>

export type ProjectChoice = Readonly<{
  slug: string
  name: string
  key: string
}>

export const allPages = <A, E, R>(
  page: (
    cursor: string | undefined
  ) => Effect.Effect<
    Readonly<{ items: ReadonlyArray<A>; nextCursor: string | null }>,
    E,
    R
  >,
  first?: string
) =>
  Effect.gen(function* () {
    const items: Array<A> = []
    let cursor = first
    for (;;) {
      const current = yield* page(cursor)
      items.push(...current.items)
      if (current.nextCursor === null) return items
      cursor = current.nextCursor
    }
  })

const pageInput = (cursor: string | undefined) =>
  cursor === undefined ? { limit: 200 } : { limit: 200, cursor }

const decodeOrgs = Schema.decodeUnknownEffect(
  Tools.tools.list_orgs.successSchema
)
const decodeProjects = Schema.decodeUnknownEffect(
  Tools.tools.list_projects.successSchema
)

export const myOrgs = (server: SavedServer) =>
  allPages((cursor) =>
    callToolAs(server, "list_orgs", pageInput(cursor), decodeOrgs)
  ).pipe(
    Effect.map((orgs) =>
      orgs.map(
        (org) => ({ slug: org.slug, name: org.name }) satisfies OrgChoice
      )
    )
  )

export const orgProjects = (server: SavedServer, org: string) =>
  allPages((cursor) =>
    callToolAs(
      server,
      "list_projects",
      { orgSlug: org, ...pageInput(cursor) },
      decodeProjects
    )
  ).pipe(
    Effect.map((projects) =>
      projects.map(
        (project) =>
          ({
            slug: project.slug,
            name: project.name,
            key: project.key
          }) satisfies ProjectChoice
      )
    )
  )

const aligned = (rows: ReadonlyArray<ReadonlyArray<string>>) => {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map((row) => (row[column] ?? "").length))
  )
  return rows.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("   ")
      .trimEnd()
  )
}

export const orgRows = (orgs: ReadonlyArray<OrgChoice>) =>
  aligned(orgs.map((org) => [org.name, org.slug]))

export const projectRows = (projects: ReadonlyArray<ProjectChoice>) =>
  aligned(projects.map((project) => [project.name, project.key, project.slug]))

export const indented = (lines: ReadonlyArray<string>) =>
  lines.map((line) => `  ${line}`).join("\n")

const savedOrg = (server: SavedServer) =>
  Option.map(Option.fromNullishOr(server.scope), (scope) =>
    sourced(scope.org, "default")
  )

const savedProject = (server: SavedServer, org: Option.Option<Sourced>) =>
  Option.flatMap(Option.fromNullishOr(server.scope), (scope) =>
    Option.isSome(org) && org.value.value === scope.org
      ? Option.map(Option.fromNullishOr(scope.project), (project) =>
          sourced(project, "default")
        )
      : Option.none()
  )

export const configuredOrg = (server: SavedServer) =>
  Effect.gen(function* () {
    const flags = yield* root
    const given = yield* explicit(flags.org, "PP_ORG")
    return Option.orElse(given, () => savedOrg(server))
  })

export const configuredProject = (
  server: SavedServer,
  org: Option.Option<Sourced>
) =>
  Effect.gen(function* () {
    const flags = yield* root
    const given = yield* explicit(flags.project, "PP_PROJECT")
    return Option.orElse(given, () => savedProject(server, org))
  })

export const resolveOrg = (server: SavedServer) =>
  Effect.gen(function* () {
    const configured = yield* configuredOrg(server)
    if (Option.isSome(configured)) return configured.value
    const orgs = yield* myOrgs(server)
    const [only] = orgs
    if (only !== undefined && orgs.length === 1) {
      return sourced(only.slug, "only")
    }
    return yield* usage(
      orgs.length === 0
        ? `You don't belong to any org on ${server.origin} yet.`
        : `This command needs an org. Yours:\n\n${indented(orgRows(orgs))}\n\nPass --org <slug>, or make one your default with \`pp use <slug>\`.`
    )
  })

export const resolveProject = (
  server: SavedServer,
  org: Option.Option<Sourced>,
  otherwise = ""
) =>
  Effect.gen(function* () {
    const configured = yield* configuredProject(server, org)
    if (Option.isSome(configured)) return configured.value
    if (Option.isNone(org)) {
      return yield* usage("This command needs an org. Pass --org <slug>.")
    }
    const projects = yield* orgProjects(server, org.value.value)
    const [only] = projects
    if (only !== undefined && projects.length === 1) {
      return sourced(only.slug, "only")
    }
    return yield* usage(
      projects.length === 0
        ? `${org.value.value} has no projects yet.${otherwise}`
        : `This command needs a project in ${org.value.value}. Its projects:\n\n${indented(projectRows(projects))}\n\nPass --project <slug>, or make one your default with \`pp use ${org.value.value}/<slug>\`.${otherwise}`
    )
  })

const flaggedProject = Effect.map(root, (flags) =>
  Option.map(flags.project, (project) => sourced(project, "flag"))
)

export type ProjectUse = Readonly<
  { from: "flag" | "configured" } | { from: "anywhere"; otherwise?: string }
>

const projectFor = (
  server: SavedServer,
  org: Option.Option<Sourced>,
  use: ProjectUse
) =>
  Match.value(use).pipe(
    Match.discriminatorsExhaustive("from")({
      flag: () => flaggedProject,
      configured: () => configuredProject(server, org),
      anywhere: ({ otherwise }) =>
        Effect.asSome(resolveProject(server, org, otherwise))
    })
  )

export const resolveScope = (
  server: SavedServer,
  fields: ReadonlyArray<Field>,
  projectUse?: ProjectUse
) =>
  Effect.gen(function* () {
    const orgField = fields.find((field) => field.name === "orgSlug")
    const projectField = fields.find((field) => field.name === "projectSlug")
    const needsOrg =
      orgField?.required === true || projectField?.required === true
    const org: Option.Option<Sourced> =
      orgField === undefined
        ? Option.none()
        : needsOrg
          ? Option.some(yield* resolveOrg(server))
          : yield* configuredOrg(server)
    const project: Option.Option<Sourced> =
      projectField === undefined
        ? Option.none()
        : yield* projectFor(
            server,
            org,
            projectUse ?? {
              from: projectField.required ? "anywhere" : "configured"
            }
          )
    const scope: Scope = { org, project }
    return scope
  })

const usedDefault = (scope: Scope) =>
  [scope.org, scope.project].some(
    (part) => Option.isSome(part) && part.value.source === "default"
  )

const scopeLabel = (scope: Scope) =>
  [scope.org, scope.project]
    .flatMap((part) => (Option.isSome(part) ? [part.value.value] : []))
    .join("/")

export const explainDefault =
  (scope: Scope) =>
  <A, R>(effect: Effect.Effect<A, CliFailure, R>) =>
    effect.pipe(
      Effect.mapError((failure) =>
        usedDefault(scope) &&
        (failure.code === ExitCode.forbidden ||
          failure.code === ExitCode.notFound)
          ? new CliFailure({
              message: `${failure.message}\n\nThis used your default ${scopeLabel(scope)}. If you no longer have access to it, pick another with \`pp use\`.`,
              code: failure.code
            })
          : failure
      )
    )
