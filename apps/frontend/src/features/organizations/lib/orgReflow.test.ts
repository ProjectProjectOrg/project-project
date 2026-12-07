import type { Org } from "@pp/shared"
import { describe, expect, it } from "vitest"

import { nextActiveOrgSlug } from "./orgReflow"

const org = (slug: string) =>
  ({ slug, name: slug, role: "owner" }) satisfies Org

describe("nextActiveOrgSlug", () => {
  it("returns the first remaining org after removing the deleted one", () => {
    expect(
      nextActiveOrgSlug([org("acme"), org("globex"), org("initech")], "acme")
    ).toBe("globex")
  })

  it("returns null when no orgs remain", () => {
    expect(nextActiveOrgSlug([org("acme")], "acme")).toBeNull()
  })
})
