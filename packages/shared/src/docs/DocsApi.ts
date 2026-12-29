import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Schema from "effect/Schema"

import { OrgAccess, RequiresOrg } from "../access/OrgAccess"
import { Authentication } from "../auth/Authentication"
import { DocConflict, Forbidden, NotFound } from "../errors"
import { OrgPath } from "../http/paths"
import { Slug } from "../projects/Project"
import {
  CreateOrgDocInput,
  Doc,
  DocId,
  DocSpaceSummary,
  DocTextHit,
  DocTree,
  MoveOrgDocInput,
  OrgDocsQuery,
  OrgDocsSearchQuery,
  PinDocInput,
  RenameDocInput,
  UpdateDocInput
} from "./Doc"
import { DocRoomSnapshot } from "./DocRoom"

const OrgDocPath = Schema.Struct({ orgSlug: Slug, id: DocId })

export const DocsGroup = HttpApiGroup.make("docs")
  .add(
    HttpApiEndpoint.get("spaces", "/orgs/:orgSlug/docs/spaces", {
      params: OrgPath,
      success: Schema.Array(DocSpaceSummary)
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.get("orgList", "/orgs/:orgSlug/docs", {
      params: OrgPath,
      query: OrgDocsQuery,
      success: DocTree
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.get("orgTextSearch", "/orgs/:orgSlug/docs/text-search", {
      params: OrgPath,
      query: OrgDocsSearchQuery,
      success: Schema.Array(DocTextHit)
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.get("orgGet", "/orgs/:orgSlug/docs/:id", {
      params: OrgDocPath,
      success: Doc,
      error: NotFound
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    // The doc's live room as it is now, for the editor to start from before
    // its connection is up; null when there's none to start from. Separate
    // from the doc so it's never cached: a stale one would let someone type
    // into text that's already gone.
    HttpApiEndpoint.get(
      "orgRoomSnapshot",
      "/orgs/:orgSlug/docs/:id/room-snapshot",
      {
        params: OrgDocPath,
        success: Schema.NullOr(DocRoomSnapshot),
        error: NotFound
      }
    )
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.post("orgCreate", "/orgs/:orgSlug/docs", {
      params: OrgPath,
      payload: CreateOrgDocInput,
      success: Doc,
      error: [NotFound, Forbidden, DocConflict]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.put("orgUpdate", "/orgs/:orgSlug/docs/:id", {
      params: OrgDocPath,
      payload: UpdateDocInput,
      success: Doc,
      error: [NotFound, Forbidden]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.post("orgRename", "/orgs/:orgSlug/docs/:id/rename", {
      params: OrgDocPath,
      payload: RenameDocInput,
      success: Doc,
      error: [NotFound, Forbidden, DocConflict]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.post("orgMove", "/orgs/:orgSlug/docs/:id/move", {
      params: OrgDocPath,
      payload: MoveOrgDocInput,
      success: Doc,
      error: [NotFound, Forbidden, DocConflict]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.post("orgPin", "/orgs/:orgSlug/docs/:id/pin", {
      params: OrgDocPath,
      payload: PinDocInput,
      success: Doc,
      error: [NotFound, Forbidden]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .add(
    HttpApiEndpoint.delete("orgDelete", "/orgs/:orgSlug/docs/:id", {
      params: OrgDocPath,
      success: HttpApiSchema.NoContent,
      error: [NotFound, Forbidden]
    })
      .annotate(RequiresOrg, "membership")
      .middleware(OrgAccess)
  )
  .middleware(Authentication)
