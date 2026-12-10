import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Schema from "effect/Schema"

import { ProjectAccess, RequiresProject } from "../access/ProjectAccess"
import { Authentication } from "../auth/Authentication"
import { ProjectPath } from "../http/paths"
import { Slug } from "../projects/Project"
import {
  CreateViewInput,
  ReorderViewInput,
  SharedView,
  UpdateViewInput,
  ViewKey
} from "./View"

const ViewPath = Schema.Struct({ orgSlug: Slug, slug: Slug, key: ViewKey })

export const ViewsGroup = HttpApiGroup.make("views")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgSlug/projects/:slug/views", {
      params: ProjectPath,
      success: Schema.Array(SharedView)
    })
      .annotate(RequiresProject, { ticket: ["read"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post("create", "/orgs/:orgSlug/projects/:slug/views", {
      params: ProjectPath,
      payload: CreateViewInput,
      success: SharedView
    })
      .annotate(RequiresProject, { view: ["manage"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.patch(
      "update",
      "/orgs/:orgSlug/projects/:slug/views/:key",
      {
        params: ViewPath,
        payload: UpdateViewInput,
        success: SharedView
      }
    )
      .annotate(RequiresProject, { view: ["manage"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.patch(
      "reorder",
      "/orgs/:orgSlug/projects/:slug/views/:key/order",
      {
        params: ViewPath,
        payload: ReorderViewInput,
        success: SharedView
      }
    )
      .annotate(RequiresProject, { view: ["manage"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/orgs/:orgSlug/projects/:slug/views/:key",
      {
        params: ViewPath,
        success: HttpApiSchema.NoContent
      }
    )
      .annotate(RequiresProject, { view: ["manage"] })
      .middleware(ProjectAccess)
  )
  .middleware(Authentication)
