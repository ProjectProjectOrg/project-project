import { Forbidden, type OrgScope, type ProjectScope } from "@pp/shared"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"

import {
  type DocAccess,
  type DocSpace,
  type DocSpaceOwner,
  projectDocSpace
} from "../docs/docSpace"

export const personalSpace = ({
  orgSlug,
  organizationId,
  userId
}: OrgScope["Service"]) =>
  ({ kind: "personal", orgSlug, organizationId, userId }) satisfies DocSpace

export const generalSpace = ({
  orgSlug,
  organizationId
}: OrgScope["Service"]) =>
  ({ kind: "general", orgSlug, organizationId }) satisfies DocSpace

export const canReadOrgDocs = (
  scope: OrgScope["Service"],
  { kind, userId }: Pick<DocSpaceOwner, "kind" | "userId">
) =>
  scope.permissions.can({ docs: ["read"] }) &&
  (kind === "general" || (kind === "personal" && userId === scope.userId))

export const orgDocAccess = (scope: OrgScope["Service"], space: DocSpace) =>
  canReadOrgDocs(scope, {
    kind: space.kind,
    userId: space.kind === "personal" ? space.userId : null
  })
    ? Option.some({
        space,
        canWrite: scope.permissions.can({ docs: ["write"] })
      } satisfies DocAccess)
    : Option.none()

export const projectDocAccess = (scope: ProjectScope["Service"]) =>
  ({
    space: projectDocSpace(scope),
    canWrite: scope.permissions.can({ docs: ["write"] })
  }) satisfies DocAccess

export const readableProjectDocs = (scope: ProjectScope["Service"]) =>
  scope.permissions.can({ docs: ["read"] })
    ? Option.some(projectDocAccess(scope))
    : Option.none()

export const writableSpace = ({ space, canWrite }: DocAccess) =>
  canWrite ? Effect.succeed(space) : Effect.fail(new Forbidden())
