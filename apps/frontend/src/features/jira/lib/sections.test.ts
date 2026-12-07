import { describe, expect, it } from "vitest"

import { buildJiraImportDraft } from "./draft"
import { jiraSectionSummary } from "./sections"
import { jiraSetupCounts } from "./setup"
import { testRequirements as requirements, testTypes } from "./testRequirements"

const { setup } = buildJiraImportDraft(requirements, null, testTypes)
const counts = jiraSetupCounts(setup, requirements, 0)

describe("jiraSectionSummary", () => {
  it("summarises statuses by how many they collapse onto", () => {
    expect(jiraSectionSummary("statuses", counts, setup)).toBe(
      "3 Jira statuses → 2 statuses"
    )
  })
})
