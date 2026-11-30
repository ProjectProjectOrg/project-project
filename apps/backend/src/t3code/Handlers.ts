import { T3CodeConnections } from "@pp/integration-t3code/Connections"
import { T3CodeLaunchSettings } from "@pp/integration-t3code/LaunchSettings"
import * as Projects from "@pp/server-core/projects/Projects"
import { AppApi, CurrentUser, OrgScope, ProjectScope } from "@pp/shared"
import * as Effect from "effect/Effect"
import { HttpApiBuilder } from "effect/http-api"

import * as TicketStarts from "./TicketStarts"

export const T3CodeHandlerLive = HttpApiBuilder.group(
  AppApi,
  "t3code",
  (handlers) =>
    handlers
      .handle("profile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.getProfile(user.id)
        })
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.beginConnect(user.id, payload.mcpUrl)
        })
      )
      .handle("checkProfile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.checkProfile(user.id)
        })
      )
      .handle("disconnectProfile", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const connections = yield* T3CodeConnections
          return yield* connections.disconnectProfile(user.id)
        })
      )
      .handle("launchSettings", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const settings = yield* T3CodeLaunchSettings
          return yield* settings.get(user.id)
        })
      )
      .handle("updateLaunchSettings", ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const settings = yield* T3CodeLaunchSettings
          return yield* settings.update(user.id, payload)
        })
      )
      .handle("capabilities", () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser
          const settings = yield* T3CodeLaunchSettings
          return yield* settings.capabilities(user.id)
        })
      )
      .handle("orgProjects", () =>
        Effect.gen(function* () {
          const scope = yield* OrgScope
          const projects = yield* Projects.Projects
          const settings = yield* T3CodeLaunchSettings
          // The projects this member can see in the organization.
          const visible = yield* projects.list()
          return yield* settings.orgProjects(
            scope.userId,
            scope.organizationId,
            visible.map((project) => ({
              slug: project.slug,
              name: project.name
            }))
          )
        })
      )
      .handle("startTicket", ({ params, payload }) =>
        Effect.flatMap(TicketStarts.T3CodeTicketStarts, (starts) =>
          starts.start(params.id, payload)
        )
      )
      .handle("setProject", ({ payload }) =>
        Effect.gen(function* () {
          const scope = yield* ProjectScope
          const settings = yield* T3CodeLaunchSettings
          return yield* settings.setProject(
            scope.userId,
            scope.projectId,
            payload
          )
        })
      )
)
