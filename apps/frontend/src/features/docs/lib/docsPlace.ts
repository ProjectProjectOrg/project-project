import { DocId, type DocSpaceRef } from "@pp/shared"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

const PLACES = ["personal", "general", "projects"] as const

export type DocsPlace = "home" | (typeof PLACES)[number]

const decodeDocId = Schema.decodeUnknownOption(DocId)

export const docsLocation = (pathname: string, orgSlug: string) => {
  const prefix = `/orgs/${orgSlug}/docs`
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null
  const [sub = ""] = pathname.slice(prefix.length + 1).split("/")
  const page: DocsPlace | undefined =
    sub === "" ? "home" : PLACES.find((place) => place === sub)
  return page === undefined
    ? { page: null, viewing: Option.getOrNull(decodeDocId(sub)) }
    : { page, viewing: null }
}

export const placeOfSpace = (space: DocSpaceRef) =>
  (space.kind === "project" ? "projects" : space.kind) satisfies DocsPlace
