import { docSpace } from "@pp/db/schema"
import type { DocSpaceKind, DocSpaceRef } from "@pp/shared"
import { and, eq } from "drizzle-orm"

import type { TicketProject } from "../tickets/ticketProject"

export type DocOrg = Pick<TicketProject, "orgSlug" | "organizationId">

export type DocSpace = DocOrg &
  Readonly<
    | { kind: "personal"; userId: string }
    | { kind: "general" }
    | { kind: "project"; projectId: string; slug: string }
  >

export type DocAccess = Readonly<{ space: DocSpace; canWrite: boolean }>

export type DocSpaceOwner = Readonly<{
  kind: DocSpaceKind
  userId: string | null
  projectId: string | null
}>

export const projectIdOf = (space: DocSpace) =>
  space.kind === "project" ? space.projectId : null

export const spaceOwner = (space: DocSpace) =>
  ({
    kind: space.kind,
    userId: space.kind === "personal" ? space.userId : null,
    projectId: projectIdOf(space)
  }) satisfies DocSpaceOwner

export const spaceKey = ({ kind, userId, projectId }: DocSpaceOwner) =>
  [kind, projectId ?? userId ?? ""].join("/")

export const isSpace = (space: DocSpace) => {
  const owner = spaceOwner(space)
  return and(
    eq(docSpace.organizationId, space.organizationId),
    eq(docSpace.kind, owner.kind),
    owner.userId === null ? undefined : eq(docSpace.userId, owner.userId),
    owner.projectId === null
      ? undefined
      : eq(docSpace.projectId, owner.projectId)
  )
}

export const spaceRef = (space: DocSpace) =>
  (space.kind === "project"
    ? { kind: space.kind, projectSlug: space.slug }
    : { kind: space.kind }) satisfies DocSpaceRef

export const projectDocSpace = ({
  orgSlug,
  organizationId,
  projectId,
  slug
}: TicketProject) =>
  ({
    kind: "project",
    orgSlug,
    organizationId,
    projectId,
    slug
  }) satisfies DocSpace
