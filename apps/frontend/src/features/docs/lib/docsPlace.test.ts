import { expect, it } from "vitest"

import { docsLocation } from "./docsPlace"

const at = (path: string) => docsLocation(path, "acme")

it("tells the docs places from an open doc, and other pages from both", () => {
  expect(at("/orgs/acme/docs")).toEqual({ page: "home", viewing: null })
  expect(at("/orgs/acme/docs/projects")).toEqual({
    page: "projects",
    viewing: null
  })
  expect(at("/orgs/acme/docs/abcd1234")).toEqual({
    page: null,
    viewing: "abcd1234"
  })
  expect(at("/orgs/acme/docsy")).toBeNull()
  expect(at("/orgs/acme/projects/web/docs")).toBeNull()
})
