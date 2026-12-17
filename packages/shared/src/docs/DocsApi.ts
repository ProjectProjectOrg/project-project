import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Schema from "effect/Schema"

import { ProjectAccess, RequiresProject } from "../access/ProjectAccess"
import { Authentication } from "../auth/Authentication"
import { DocConflict, NotFound } from "../errors"
import { ProjectPath } from "../http/paths"
import { Slug } from "../projects/Project"
import { TicketTextSearchQuery } from "../tickets/TicketTextSearch"
import {
  CreateDocInput,
  Doc,
  DocId,
  DocTextHit,
  DocTree,
  MoveDocInput,
  PinDocInput,
  RenameDocInput,
  UpdateDocInput
} from "./Doc"
import { DocRoomSnapshot } from "./DocRoom"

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
    HttpApiEndpoint.get(
      "textSearch",
      "/orgs/:orgSlug/projects/:slug/docs/text-search",
      {
        params: ProjectPath,
        query: TicketTextSearchQuery,
        success: Schema.Array(DocTextHit)
      }
    )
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
    // The doc's live room as it is now, for the editor to start from before
    // its connection is up; null when there's none to start from. Separate
    // from the doc so it's never cached: a stale one would let someone type
    // into text that's already gone.
    HttpApiEndpoint.get(
      "roomSnapshot",
      "/orgs/:orgSlug/projects/:slug/docs/:id/room-snapshot",
      {
        params: DocPathParams,
        success: Schema.NullOr(DocRoomSnapshot)
      }
    )
      .annotate(RequiresProject, { docs: ["read"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post("create", "/orgs/:orgSlug/projects/:slug/docs", {
      params: ProjectPath,
      payload: CreateDocInput,
      success: Doc,
      error: [NotFound, DocConflict]
    })
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.put("update", "/orgs/:orgSlug/projects/:slug/docs/:id", {
      params: DocPathParams,
      payload: UpdateDocInput,
      success: Doc,
      error: NotFound
    })
      .annotate(RequiresProject, { docs: ["write"] })
      .middleware(ProjectAccess)
  )
  .add(
    HttpApiEndpoint.post(
      "rename",
      "/orgs/:orgSlug/projects/:slug/docs/:id/rename",
      {
        params: DocPathParams,
        payload: RenameDocInput,
        success: Doc,
        error: [NotFound, DocConflict]
      }
    )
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
    HttpApiEndpoint.post("pin", "/orgs/:orgSlug/projects/:slug/docs/:id/pin", {
      params: DocPathParams,
      payload: PinDocInput,
      success: Doc,
      error: NotFound
    })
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
  .middleware(Authentication)
