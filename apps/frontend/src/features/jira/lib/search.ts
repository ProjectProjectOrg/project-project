import * as Schema from "effect/Schema"

export const jiraImportSteps = ["scan", "setup", "review"] as const

export const jiraSetupSections = [
  "people",
  "statuses",
  "types",
  "priorities",
  "tags",
  "sprints",
  "destination"
] as const

export const JiraImportSearch = Schema.Struct({
  step: Schema.optional(Schema.Literals(jiraImportSteps)),
  section: Schema.optional(Schema.Literals(jiraSetupSections)),
  reconfigure: Schema.optional(Schema.Literal("true"))
})

export type JiraImportSearch = typeof JiraImportSearch.Type
