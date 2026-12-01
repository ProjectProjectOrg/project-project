import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

import { ProjectAccess, RequiresProject } from "../access/ProjectAccess"
import { Authentication } from "../auth/Authentication"
import { AgentStartError, NotFound } from "../errors"
import { TicketPath } from "../http/paths"
import { AgentStart, StartAgentInput } from "./Agent"

export const AgentsGroup = HttpApiGroup.make("agents")
  .add(
    HttpApiEndpoint.post(
      "start",
      "/orgs/:orgSlug/projects/:slug/tickets/:id/agents/start",
      {
        params: TicketPath,
        payload: StartAgentInput,
        success: AgentStart,
        error: [...AgentStartError.members, NotFound]
      }
    )
      .annotate(RequiresProject, { ticket: ["read"] })
      .middleware(ProjectAccess)
  )
  .middleware(Authentication)
