import { describe, expect, it } from "vitest"

import { branchUrl, compareUrl } from "./branchUrl"

const repo = "acme/widgets"
const branch = "feat/T-46-editor"

describe("branchUrl", () => {
  it("links GitHub to the branch tree page", () => {
    expect(branchUrl("github", repo, branch)).toBe(
      "https://github.com/acme/widgets/tree/feat/T-46-editor"
    )
  })

  it("uses the VS Code clone deep link with an encoded https clone url", () => {
    expect(branchUrl("vscode", repo, branch)).toBe(
      "vscode://vscode.git/clone?url=https%3A%2F%2Fgithub.com%2Facme%2Fwidgets.git"
    )
  })

  it("uses the JetBrains Toolbox git checkout deep link", () => {
    expect(branchUrl("jetbrains", repo, branch)).toBe(
      "jetbrains://idea/checkout/git?idea.required.plugins.id=Git4Idea&checkout.repo=https%3A%2F%2Fgithub.com%2Facme%2Fwidgets.git"
    )
  })
})

describe("compareUrl", () => {
  it("opens GitHub's quick pull request form from base to branch", () => {
    expect(compareUrl(repo, "main", branch)).toBe(
      "https://github.com/acme/widgets/compare/main...feat/T-46-editor?quick_pull=1"
    )
  })
})
