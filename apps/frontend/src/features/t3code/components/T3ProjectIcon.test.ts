import { describe, expect, it } from "vitest"

import { t3ProjectIconUrl } from "./T3ProjectIcon"

describe("t3ProjectIconUrl", () => {
  it("asks the server for a GitHub repository's favicon", () => {
    expect(
      t3ProjectIconUrl("acme", {
        repository: "github.com/acme/web",
        faviconPath: "public/favicon.svg"
      })
    ).toBe(
      "/api/orgs/acme/t3code/icon?repo=acme%2Fweb&path=public%2Ffavicon.svg"
    )
  })

  it("has none without a GitHub repository or a favicon", () => {
    expect(
      t3ProjectIconUrl("acme", {
        repository: "gitlab.com/acme/web",
        faviconPath: "favicon.ico"
      })
    ).toBeNull()
    expect(
      t3ProjectIconUrl("acme", {
        repository: "github.com/acme/web",
        faviconPath: null
      })
    ).toBeNull()
  })
})
