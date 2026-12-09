import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Schema from "effect/Schema"

import { ProjectAccess, RequiresProject } from "../access/ProjectAccess"
import { Authentication } from "../auth/Authentication"
import { DocConflict, NotFound } from "../errors"
import { ProjectPath } from "../http/paths"
import { Slug } from "../projects/Project"
import {
  CreateDocInput,
  Doc,
  DocFolderInput,
  DocId,
  DocTree,
  MoveDocFolderInput,
  MoveDocInput,
  UpdateDocInput
} from "./Doc"

const DocPathParams = Schema.Struct({ orgSlug: Slug, slug: Slug, id: DocId })

export const DocsGroup = HttpApiGroup.make("docs")
  .add(
    HttpApiEndpoint.get("list", "/orgs/:orgSlug/projects/:slug/docs", {
      params: ProjectPath,
      success: DocTree
    })
      .annotate(RequiresProject, { docs: ["read"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.get("get", "/orgs/:orgSlug/projects/:slug/docs/:id", {
      params: DocPathParams,
      success: Doc,
      error: NotFound
    })
      .annotate(RequiresProject, { docs: ["read"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post("create", "/orgs/:orgSlug/projects/:slug/docs", {
      params: ProjectPath,
      payload: CreateDocInput,
      success: Doc,
      error: DocConflict
    })
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.put("update", "/orgs/:orgSlug/projects/:slug/docs/:id", {
      params: DocPathParams,
      payload: UpdateDocInput,
      success: Doc,
      error: [NotFound, DocConflict]
    })
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post(
      "move",
      "/orgs/:orgSlug/projects/:slug/docs/:id/move",
      {
        params: DocPathParams,
        payload: MoveDocInput,
        success: Doc,
        error: [NotFound, DocConflict]
      }
    )
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.delete("delete", "/orgs/:orgSlug/projects/:slug/docs/:id", {
      params: DocPathParams,
      success: HttpApiSchema.NoContent,
      error: NotFound
    })
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post(
      "createFolder",
      "/orgs/:orgSlug/projects/:slug/docs/folders",
      {
        params: ProjectPath,
        payload: DocFolderInput,
        success: HttpApiSchema.NoContent,
        error: DocConflict
      }
    )
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post(
      "moveFolder",
      "/orgs/:orgSlug/projects/:slug/docs/folders/move",
      {
        params: ProjectPath,
        payload: MoveDocFolderInput,
        success: HttpApiSchema.NoContent,
        error: [NotFound, DocConflict]
      }
    )
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteFolder",
      "/orgs/:orgSlug/projects/:slug/docs/folders",
      {
        params: ProjectPath,
        query: DocFolderInput,
        success: HttpApiSchema.NoContent,
        error: NotFound
      }
    )
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .middleware(Authentication)
