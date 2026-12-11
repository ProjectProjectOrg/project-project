import type { T3CodeCapabilities } from "@pp/shared"
import { describe, expect, it } from "vitest"

import {
  allowedRuntimeModes,
  chosenEffort,
  DEFAULT_MODEL_ROW,
  effectiveT3Project,
  effortOption,
  keptRuntimeMode,
  modelGroups,
  modelKey,
  modelRows,
  modelTabs,
  offeredModel,
  repositoryDetail,
  selectionAt,
  selectionFor,
  stepTab,
  t3ProjectsByEnvironment
} from "./launchOptions"

const capabilities: T3CodeCapabilities = {
  approvedRuntimeMode: null,
  providers: [
    {
      instanceId: "codex",
      driverKind: "codex",
      name: "Codex",
      runtimeModes: null,
      models: [
        { id: "gpt-6-luna", label: null, favorite: false, options: [] },
        {
          id: "gpt-6.2-sol",
          label: null,
          favorite: true,
          options: [
            {
              id: "reasoningEffort",
              values: ["low", "high"],
              default: "low"
            },
            { id: "serviceTier", values: ["default"], default: "default" }
          ]
        }
      ]
    },
    {
      instanceId: "claudeAgent",
      driverKind: "claudeAgent",
      name: "Claude",
      runtimeModes: ["approval-required", "full-access"],
      models: [
        {
          id: "claude-opus-5-5",
          label: "Opus 5.5",
          favorite: false,
          options: []
        }
      ]
    }
  ]
}

describe("model options", () => {
  it("groups models by provider, favorites first", () => {
    expect(
      modelGroups(capabilities).map((group) => [
        group.name,
        group.models.map((model) => model.label)
      ])
    ).toEqual([
      ["Codex", ["gpt-6.2-sol", "gpt-6-luna"]],
      ["Claude", ["Opus 5.5"]]
    ])
  })

  it("offers only the permission modes the provider supports", () => {
    const all = ["approval-required", "auto", "full-access"] as const
    expect(allowedRuntimeModes(capabilities, null, all)).toEqual(all)
    expect(
      allowedRuntimeModes(
        capabilities,
        { instanceId: "claudeAgent", model: "claude-opus-5-5", options: {} },
        all
      )
    ).toEqual(["approval-required", "full-access"])
  })

  it("drops a permission mode the newly chosen provider doesn't support", () => {
    const claude = selectionFor(
      capabilities,
      modelKey("claudeAgent", "claude-opus-5-5")
    )
    expect(keptRuntimeMode(capabilities, claude, "auto")).toBeNull()
    expect(keptRuntimeMode(capabilities, claude, "full-access")).toBe(
      "full-access"
    )
  })

  it("round-trips a model through its select value", () => {
    expect(
      selectionFor(capabilities, modelKey("claudeAgent", "claude-opus-5-5"))
    ).toEqual({
      instanceId: "claudeAgent",
      model: "claude-opus-5-5",
      options: {}
    })
    expect(selectionFor(capabilities, modelKey("codex", "gone"))).toBeNull()
  })

  it("finds the effort option, whatever the provider calls it", () => {
    expect(
      effortOption(capabilities, {
        instanceId: "codex",
        model: "gpt-6.2-sol",
        options: {}
      })?.id
    ).toBe("reasoningEffort")
    expect(
      effortOption(capabilities, {
        instanceId: "claudeAgent",
        model: "claude-opus-5-5",
        options: {}
      })
    ).toBeNull()
  })
})

const asking = (options: Readonly<Record<string, string>>) => ({
  instanceId: "codex",
  model: "gpt-6.2-sol",
  options
})

describe("effort", () => {
  const sol = modelKey("codex", "gpt-6.2-sol")

  it("starts with the effort a selection asks for, else the model's default", () => {
    expect(
      chosenEffort(capabilities, asking({ reasoningEffort: "high" }))
    ).toBe("high")
    expect(chosenEffort(capabilities, asking({}))).toBe("low")
    expect(chosenEffort(capabilities, null)).toBeNull()
  })

  it("stores an effort only when it isn't the default, keeping other options", () => {
    const current = asking({ serviceTier: "default", reasoningEffort: "high" })
    expect(selectionAt(capabilities, current, sol, "low")).toEqual(
      asking({ serviceTier: "default" })
    )
    expect(selectionAt(capabilities, current, sol, "high")).toEqual(current)
    expect(
      selectionAt(capabilities, current, DEFAULT_MODEL_ROW, "high")
    ).toBeNull()
  })
})

describe("effectiveT3Project", () => {
  const base = {
    slug: "web",
    name: "Web",
    chosen: null,
    suggested: null,
    matches: []
  }
  const a = { environmentId: "laptop", id: "a", title: "a" }
  const b = { environmentId: "desktop", id: "b", title: "b" }

  it("prefers the member's choice, then the repository match", () => {
    expect(effectiveT3Project({ ...base, chosen: a, suggested: b })).toEqual({
      project: a,
      source: "chosen"
    })
    expect(effectiveT3Project({ ...base, suggested: b })).toEqual({
      project: b,
      source: "suggested"
    })
    expect(effectiveT3Project(base)).toBeNull()
  })
})

const project = (environmentId: string, id: string) => ({
  environmentId,
  id,
  title: id,
  repository: null,
  faviconPath: null
})

describe("t3ProjectsByEnvironment", () => {
  it("groups projects under their machine, leaving out empty machines and the excluded project", () => {
    const groups = t3ProjectsByEnvironment(
      {
        environments: [
          { id: "laptop", label: "Laptop", status: "connected" },
          { id: "desktop", label: "Desktop", status: "linked" },
          { id: "vps", label: "VPS", status: "unreachable" }
        ],
        t3Projects: [
          project("desktop", "web"),
          project("laptop", "web"),
          project("laptop", "api")
        ]
      },
      [project("laptop", "web")]
    )
    expect(
      groups.map((group) => [
        group.environment.label,
        group.projects.map((one) => one.id)
      ])
    ).toEqual([
      ["Laptop", ["api"]],
      ["Desktop", ["web"]]
    ])
  })
})

describe("offeredModel", () => {
  it("keeps a model only when the machine offers it", () => {
    const offered = { instanceId: "claude", model: "opus", options: {} }
    const missing = { instanceId: "codex", model: "gpt-6", options: {} }
    const machine = {
      approvedRuntimeMode: null,
      providers: [
        {
          instanceId: "claude",
          driverKind: null,
          name: "Claude",
          runtimeModes: null,
          models: [{ id: "opus", label: null, favorite: false, options: [] }]
        }
      ]
    }
    expect(offeredModel(machine, offered)).toBe(offered)
    expect(offeredModel(machine, missing)).toBeNull()
    expect(offeredModel(null, missing)).toBe(missing)
  })
})

describe("model picker rows", () => {
  it("has a tab for all models and one per provider", () => {
    const tabs = modelTabs(capabilities, "All")
    expect(tabs.map((tab) => [tab.label, tab.count])).toEqual([
      ["All", 3],
      ["Codex", 2],
      ["Claude", 1]
    ])
  })

  it("leads the All tab with the default, then each provider's models", () => {
    expect(
      modelRows(capabilities, "all", "", "Default").map((row) => row.label)
    ).toEqual(["Default", "gpt-6.2-sol", "gpt-6-luna", "Opus 5.5"])
    expect(
      modelRows(capabilities, "all", "", null).map((row) => row.label)
    ).toEqual(["gpt-6.2-sol", "gpt-6-luna", "Opus 5.5"])
  })

  it("shows one provider in its tab, without the default", () => {
    expect(
      modelRows(capabilities, "claudeAgent", "", "Default").map(
        (row) => row.label
      )
    ).toEqual(["Opus 5.5"])
  })

  it("matches a search on model or provider name", () => {
    expect(
      modelRows(capabilities, "all", "opus", "Default").map((row) => row.label)
    ).toEqual(["Opus 5.5"])
    expect(
      modelRows(capabilities, "all", "codex", "Default").map((row) => row.label)
    ).toEqual(["gpt-6.2-sol", "gpt-6-luna"])
  })
})

describe("stepTab", () => {
  const tabs = [{ value: "all" }, { value: "a" }, { value: "b" }]
  it("moves to the next tab and wraps around", () => {
    expect(stepTab(tabs, "all", 1)).toBe("a")
    expect(stepTab(tabs, "b", 1)).toBe("all")
    expect(stepTab(tabs, "all", -1)).toBe("b")
  })
})

describe("repositoryDetail", () => {
  it("leaves out a repository named like the project", () => {
    expect(
      repositoryDetail(
        "vite-react-template",
        "github.com/igne/vite-react-template"
      )
    ).toBeUndefined()
    expect(
      repositoryDetail("Ref Connect", "github.com/igne/ref-connect")
    ).toBeUndefined()
  })

  it("shows a repository with another name, without the host", () => {
    expect(
      repositoryDetail("Ref-Connect", "github.com/igne/ref-connect-platform")
    ).toBe("igne/ref-connect-platform")
  })
})
