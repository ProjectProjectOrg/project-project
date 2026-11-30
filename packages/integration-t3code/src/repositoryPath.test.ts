import { describe, expect, it } from "vitest"

import { repositoryPath } from "./LaunchSettings"

describe("repositoryPath", () => {
  it("makes a favicon inside the project relative", () => {
    expect(
      repositoryPath(
        "/Users/me/code/web",
        "/Users/me/code/web/public/favicon.svg"
      )
    ).toBe("public/favicon.svg")
    expect(
      repositoryPath("/Users/me/code/web/", "/Users/me/code/web/a.png")
    ).toBe("a.png")
  })

  it("keeps a relative path and drops one outside the project", () => {
    expect(repositoryPath("/x", "app/favicon.ico")).toBe("app/favicon.ico")
    expect(
      repositoryPath("/Users/me/code/web", "/Users/me/other/a.png")
    ).toBeNull()
    expect(
      repositoryPath("/Users/me/code/web", "/Users/me/code/webby/a.png")
    ).toBeNull()
    expect(repositoryPath(undefined, "/abs/a.png")).toBeNull()
    expect(repositoryPath("/x", null)).toBeNull()
  })
})
