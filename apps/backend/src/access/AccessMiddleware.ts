import * as Access from "@pp/server-core/access/Access"
import * as InstanceAdmins from "@pp/server-core/instance/InstanceAdmins"
import {
  CurrentUser,
  Forbidden,
  IncludeDeletedOrg,
  InstanceAdminAccess,
  NotFound,
  OrgAccess,
  OrgPath,
  OrgScope,
  permits,
  ProjectAccess,
  ProjectPath,
  ProjectScope,
  RequiresOrg,
  RequiresProject
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { HttpRouter } from "effect/http"
import type { HttpApiEndpoint } from "effect/http-api"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"

const requirementOf = <I, S>(
  endpoint: HttpApiEndpoint.Top,
  key: Context.Key<I, S>
) =>
  Option.match(Context.getOption(endpoint.annotations, key), {
    onNone: () =>
      Effect.die(
        `${endpoint.method} ${endpoint.path} has no ${key.key} annotation`
      ),
    onSome: Effect.succeed
  })

export const InstanceAdminAccessLive = Layer.effect(
  InstanceAdminAccess,
  Effect.gen(function* () {
    const admins = yield* InstanceAdmins.InstanceAdmins
    return InstanceAdminAccess.of(
      Effect.fn("InstanceAdminAccess")(function* (httpEffect) {
        const user = yield* CurrentUser
        if (!(yield* admins.isAdmin(user))) return yield* new NotFound()
        return yield* httpEffect
      })
    )
  })
)

export const OrgAccessLive = Layer.effect(
  OrgAccess,
  Effect.gen(function* () {
    const access = yield* Access.Access
    return OrgAccess.of(
      Effect.fn("OrgAccess")(function* (httpEffect, { endpoint }) {
        const requirement = yield* requirementOf(endpoint, RequiresOrg)
        const { orgSlug } = yield* HttpRouter.schemaPathParams(OrgPath).pipe(
          Effect.catchTag("SchemaError", () => new NotFound())
        )
        const scope = yield* access.org(orgSlug, {
          includeDeleted: Context.get(endpoint.annotations, IncludeDeletedOrg)
        })
        if (!permits(scope.permissions, requirement)) {
          return yield* new Forbidden()
        }
        return yield* Effect.provideService(httpEffect, OrgScope, scope)
      })
    )
  })
)

export const ProjectAccessLive = Layer.effect(
  ProjectAccess,
  Effect.gen(function* () {
    const access = yield* Access.Access
    return ProjectAccess.of(
      Effect.fn("ProjectAccess")(function* (httpEffect, { endpoint }) {
        const requirement = yield* requirementOf(endpoint, RequiresProject)
        const { orgSlug, slug } = yield* HttpRouter.schemaPathParams(
          ProjectPath
        ).pipe(Effect.catchTag("SchemaError", () => new NotFound()))
        const scope = yield* access.project(orgSlug, slug)
        if (!permits(scope.permissions, requirement)) {
          return yield* new Forbidden()
        }
        return yield* Effect.provideService(httpEffect, ProjectScope, scope)
      })
    )
  })
)
