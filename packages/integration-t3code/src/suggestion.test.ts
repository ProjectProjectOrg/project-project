import { describe, expect, it } from "vitest"

import { suggestT3Project } from "./suggestion"

const t3Projects = [
  { id: "a", repository: "github.com/igne-agency/web" },
  { id: "b", repository: "github.com/igne-agency/api" },
  { id: "c", repository: null }
]

describe("suggestT3Project", () => {
  it("matches a GitHub repository regardless of case", () => {
    expect(
      suggestT3Project([{ owner: "IGNE-Agency", name: "Web" }], t3Projects)
    ).toBe("a")
  })

  it("suggests nothing without a match", () => {
    expect(suggestT3Project([], t3Projects)).toBeNull()
    expect(
      suggestT3Project([{ owner: "someone", name: "else" }], t3Projects)
    ).toBeNull()
  })

  it("suggests nothing when several T3 Code projects match", () => {
    expect(
      suggestT3Project(
        [
          { owner: "igne-agency", name: "web" },
          { owner: "igne-agency", name: "api" }
        ],
        t3Projects
      )
    ).toBeNull()
  })
})
