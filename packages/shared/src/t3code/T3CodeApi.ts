import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { OrgAccess, RequiresOrg } from "../access/OrgAccess"
import { ProjectAccess, RequiresProject } from "../access/ProjectAccess"
import { Authentication } from "../auth/Authentication"
import {
  NotFound,
  T3CodeAddressInvalid,
  T3CodeCannotStartThreads,
  T3CodeError,
  T3CodeNotConnected,
  T3CodeProjectNotChosen,
  T3CodeReconnectRequired,
  T3CodeTemplateInvalid
} from "../errors"
import { OrgPath, ProjectPath, TicketPath } from "../http/paths"
import {
  ConnectT3CodeInput,
  PersonalT3Code,
  SetT3CodeProjectInput,
  StartT3CodeTicketInput,
  T3CodeAuthorization,
  T3CodeCapabilities,
  T3CodeLaunchSettings,
  T3CodeOrgProjects,
  T3CodeTicketStart,
  UpdateT3CodeLaunchSettingsInput
} from "./T3Code"

/** Failures of a call that reaches the member's T3 Code. */
const reachT3Code = [T3CodeNotConnected, T3CodeReconnectRequired, T3CodeError]

export const T3CodeGroup = HttpApiGroup.make("t3code")
  .add(
    HttpApiEndpoint.get("profile", "/integrations/t3code/profile", {
      success: PersonalT3Code
    })
  )
  .add(
    HttpApiEndpoint.post("connect", "/integrations/t3code/connect", {
      payload: ConnectT3CodeInput,
      success: T3CodeAuthorization,
      error: [T3CodeAddressInvalid, T3CodeError]
    })
  )
  .add(
    HttpApiEndpoint.post("checkProfile", "/integrations/t3code/profile/check", {
      success: PersonalT3Code,
      error: [T3CodeNotConnected]
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "disconnectProfile",
      "/integrations/t3code/profile",
      {
        success: PersonalT3Code
      }
    )
  )
  .add(
    HttpApiEndpoint.get("launchSettings", "/integrations/t3code/settings", {
      success: T3CodeLaunchSettings
    })
  )
  .add(
    HttpApiEndpoint.put(
      "updateLaunchSettings",
      "/integrations/t3code/settings",
      {
        payload: UpdateT3CodeLaunchSettingsInput,
        success: T3CodeLaunchSettings,
        error: [T3CodeTemplateInvalid]
      }
    )
  )
  .add(
    HttpApiEndpoint.get("capabilities", "/integrations/t3code/capabilities", {
      success: T3CodeCapabilities,
      error: reachT3Code
    })
  )
  .add(
    HttpApiEndpoint.get("orgProjects", "/orgs/:orgSlug/t3code/projects", {
      params: OrgPath,
      success: T3CodeOrgProjects,
      error: reachT3Code
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.put(
      "setProject",
      "/orgs/:orgSlug/projects/:slug/t3code/project",
      {
        params: ProjectPath,
        payload: SetT3CodeProjectInput,
        success: SetT3CodeProjectInput
      }
    )
      .annotate(RequiresProject, { ticket: ["read"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post(
      "startTicket",
      "/orgs/:orgSlug/projects/:slug/tickets/:id/t3code/start",
      {
        params: TicketPath,
        payload: StartT3CodeTicketInput,
        success: T3CodeTicketStart,
        error: [
          ...reachT3Code,
          T3CodeProjectNotChosen,
          T3CodeCannotStartThreads,
          NotFound
        ]
      }
    )
      .annotate(RequiresProject, { ticket: ["read"] })
      .middleware(ProjectAccess)
  )
  .middleware(Authentication)
