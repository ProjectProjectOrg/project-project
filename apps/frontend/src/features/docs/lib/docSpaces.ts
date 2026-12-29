import type {
  CreateOrgDocInput,
  DocSpaceRef,
  DocSpaceSummary,
  DocTree,
  MoveOrgDocInput
} from "@pp/shared"

export const spaceKey = (space: DocSpaceRef) =>
  space.kind === "project" ? `project:${space.projectSlug}` : space.kind

export const sameSpace = (a: DocSpaceRef, b: DocSpaceRef) =>
  spaceKey(a) === spaceKey(b)

export const projectOf = (space: DocSpaceRef) =>
  space.kind === "project" ? space.projectSlug : null

export const docsIn = (tree: DocTree, space: DocSpaceRef) =>
  ({
    docs: tree.docs.filter((doc) => sameSpace(doc.space, space))
  }) satisfies DocTree

export const spaceOfInput = (input: CreateOrgDocInput) =>
  input.space === "project"
    ? ({
        kind: "project",
        projectSlug: input.projectSlug
      } satisfies DocSpaceRef)
    : ({ kind: input.space } satisfies DocSpaceRef)

export const spaceInput = (space: DocSpaceRef) =>
  space.kind === "project"
    ? { space: space.kind, projectSlug: space.projectSlug }
    : { space: space.kind }

export const moveToSpace = (space: DocSpaceRef) =>
  (space.kind === "project"
    ? {
        parentId: null,
        targetSpace: space.kind,
        targetProjectSlug: space.projectSlug
      }
    : { parentId: null, targetSpace: space.kind }) satisfies MoveOrgDocInput

export const spaceOfMove = (to: MoveOrgDocInput) => {
  if (to.targetSpace === undefined) return null
  return to.targetSpace === "project"
    ? ({
        kind: to.targetSpace,
        projectSlug: to.targetProjectSlug
      } satisfies DocSpaceRef)
    : ({ kind: to.targetSpace } satisfies DocSpaceRef)
}

const SPACE_ORDER = { personal: 0, general: 1, project: 2 }

export const orderedSpaces = <Space extends DocSpaceRef>(
  spaces: ReadonlyArray<Space>,
  labelOf: (space: Space) => string
) =>
  spaces.toSorted(
    (a, b) =>
      SPACE_ORDER[a.kind] - SPACE_ORDER[b.kind] ||
      labelOf(a).localeCompare(labelOf(b))
  )

export const writableSpaces = (spaces: ReadonlyArray<DocSpaceSummary>) =>
  spaces.filter((space) => space.canWrite)

export const spaceCount = (
  spaces: ReadonlyArray<DocSpaceSummary>,
  space: DocSpaceRef
) => spaces.find((each) => sameSpace(each, space))?.docCount ?? null

export const projectDocCount = (spaces: ReadonlyArray<DocSpaceSummary>) =>
  spaces.reduce(
    (total, space) =>
      space.kind === "project" ? total + space.docCount : total,
    0
  )
