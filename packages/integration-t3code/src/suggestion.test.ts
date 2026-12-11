import { describe, expect, it } from "vitest"

import { suggestT3Project } from "./suggestion"

const t3Projects = [
  {
    environmentId: "laptop",
    id: "a",
    repository: "github.com/igne-agency/web"
  },
  {
    environmentId: "laptop",
    id: "b",
    repository: "github.com/igne-agency/api"
  },
  { environmentId: "laptop", id: "c", repository: null }
]

describe("suggestT3Project", () => {
  it("matches a GitHub repository regardless of case", () => {
    expect(
      suggestT3Project(
        [{ owner: "IGNE-Agency", name: "Web" }],
        t3Projects,
        "laptop"
      )?.id
    ).toBe("a")
  })

  it("suggests nothing without a match", () => {
    expect(suggestT3Project([], t3Projects, "laptop")).toBeNull()
    expect(
      suggestT3Project(
        [{ owner: "someone", name: "else" }],
        t3Projects,
        "laptop"
      )
    ).toBeNull()
  })

  it("suggests nothing when several T3 Code projects match", () => {
    expect(
      suggestT3Project(
        [
          { owner: "igne-agency", name: "web" },
          { owner: "igne-agency", name: "api" }
        ],
        t3Projects,
        "laptop"
      )
    ).toBeNull()
  })

  it("prefers the connected machine when the repository is on several", () => {
    const desktop = {
      environmentId: "desktop",
      id: "d",
      repository: "github.com/igne-agency/web"
    }
    const web = [{ owner: "igne-agency", name: "web" }]
    expect(suggestT3Project(web, [...t3Projects, desktop], "desktop")).toBe(
      desktop
    )
    expect(suggestT3Project(web, [...t3Projects, desktop], "phone")).toBeNull()
  })
})
