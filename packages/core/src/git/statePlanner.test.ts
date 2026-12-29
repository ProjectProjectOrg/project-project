import { TicketId, TicketStatus } from "@pp/shared"
import * as DateTime from "effect/DateTime"
import { identity } from "effect/Function"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import type * as GitHub from "../github/GitHub"
import {
  planAutomaticBranchLinks,
  planClosingBranchLinks,
  planAutomaticStacks,
  planPullRequestWebhookTicket,
  planStackPullRequests,
  pullRequestLanded,
  planTicketGitStates,
  type TicketGitStateInput
} from "./statePlanner"

const now = DateTime.toDate(DateTime.makeUnsafe("2026-05-08T10:00:00.000Z"))
const ticketId = Schema.decodeUnknownSync(TicketId)
const ticketStatus = Schema.decodeUnknownSync(TicketStatus)

const baseTicket = {
  id: ticketId("T-1"),
  status: ticketStatus("in_progress"),
  branch: null,
  pr: null,
  prState: null,
  prDraft: false,
  lastTransitionedPr: null
} satisfies TicketGitStateInput

function raw(overrides: Partial<GitHub.RawProjectStates> = {}) {
  return {
    defaultBranch: "main",
    existingBranches: new Set(),
    prByBranch: new Map(),
    mergedPrsByBranch: new Map(),
    openPullRequestText: new Map(),
    fetchedAt: now,
    ...overrides
  } satisfies GitHub.RawProjectStates
}

const pullRequest = (overrides: Partial<GitHub.RawBranchEntry> = {}) =>
  ({
    headRefName: "feat/T-1",
    baseRefName: "main",
    state: "open",
    draft: false,
    number: 42,
    url: "https://github.test/pr/42",
    title: "Ship it",
    mergedAt: null,
    checks: "passing",
    ...overrides
  }) satisfies GitHub.RawBranchEntry

const withPullRequest = (pr: GitHub.RawBranchEntry) =>
  raw({
    existingBranches: new Set(["feat/T-1"]),
    prByBranch: new Map([["feat/T-1", pr]])
  })

describe("planTicketGitStates", () => {
  it("marks tickets without branches without writes", () => {
    const plan = planTicketGitStates([baseTicket], raw(), now)

    expect(plan.states).toEqual({
      "T-1": { tag: "no_branch", baseBranch: "main" }
    })
    expect(plan.writes).toEqual([])
  })

  it("marks missing remote branches as stale", () => {
    const plan = planTicketGitStates(
      [{ ...baseTicket, branch: "feat/T-1" }],
      raw(),
      now
    )

    expect(plan.states["T-1"]).toEqual({
      tag: "stale_branch",
      name: "feat/T-1"
    })
    expect(plan.writes).toEqual([])
  })

  it("records a merge into another branch as not landed yet", () => {
    const plan = planTicketGitStates(
      [{ ...baseTicket, branch: "feat/T-1" }],
      withPullRequest(pullRequest({ state: "merged", baseRefName: "release" })),
      now
    )

    expect(plan.states["T-1"]).toEqual({
      tag: "pr_merged",
      branch: "feat/T-1",
      baseBranch: "release",
      number: 42,
      url: "https://github.test/pr/42",
      title: "Ship it",
      mergedAt: now
    })
    expect(plan.writes).toEqual([
      {
        ticketId: "T-1",
        patch: {
          pr: 42,
          prState: "merged",
          prDraft: false,
          lastTransitionedPr: null,
          prBase: "release"
        }
      }
    ])
  })

  it.each([
    ["before the child", "2026-05-01T08:00:00Z", null],
    ["at the same time as the child", "2026-05-01T09:00:00Z", null],
    ["after the child", "2026-05-01T10:00:00Z", 42]
  ])(
    "uses a historical base merge %s despite an open replacement",
    (_, mergedAt, lastTransitionedPr) => {
      const child = pullRequest({
        state: "merged",
        baseRefName: "api",
        mergedAt: DateTime.toDate(DateTime.makeUnsafe("2026-05-01T09:00:00Z"))
      })
      const historicalBase = {
        ...pullRequest({
          headRefName: "api",
          number: 40,
          mergedAt: DateTime.toDate(DateTime.makeUnsafe(mergedAt))
        }),
        state: "merged" as const
      }
      const plan = planTicketGitStates(
        [{ ...baseTicket, branch: "feat/T-1" }],
        raw({
          prByBranch: new Map([
            ["feat/T-1", child],
            ["api", pullRequest({ headRefName: "api", number: 50 })]
          ]),
          mergedPrsByBranch: new Map([["api", [historicalBase]]])
        }),
        now
      )

      expect(plan.writes).toEqual([
        {
          ticketId: "T-1",
          patch: {
            pr: 42,
            prState: "merged",
            prDraft: false,
            lastTransitionedPr,
            prBase: "api"
          }
        }
      ])
    }
  )

  it("does not rewrite a merged PR it already recorded", () => {
    const plan = planTicketGitStates(
      [
        {
          ...baseTicket,
          status: ticketStatus("done"),
          branch: "feat/T-1",
          pr: 42,
          prState: "merged",
          prBase: "main",
          lastTransitionedPr: 42
        }
      ],
      withPullRequest(pullRequest({ state: "merged", mergedAt: now })),
      now
    )

    expect(plan.writes).toEqual([])
  })

  it("fills in or follows the base of a pull request it already recorded", () => {
    const recorded = {
      ...baseTicket,
      branch: "feat/T-1",
      pr: 42,
      prState: "open" as const
    }
    for (const prBase of [undefined, "feat/T-0"]) {
      const plan = planTicketGitStates(
        [{ ...recorded, prBase }],
        withPullRequest(pullRequest()),
        now
      )
      expect(plan.writes).toEqual([
        { ticketId: "T-1", patch: { prBase: "main" } }
      ])
    }
  })

  it("records a draft PR becoming ready for review", () => {
    const plan = planTicketGitStates(
      [
        {
          ...baseTicket,
          branch: "feat/T-1",
          pr: 42,
          prState: "open",
          prDraft: true
        }
      ],
      withPullRequest(pullRequest({ draft: false })),
      now
    )

    expect(plan.writes).toEqual([
      {
        ticketId: "T-1",
        patch: { pr: 42, prState: "open", prDraft: false, prBase: "main" }
      }
    ])
  })
})

describe("planPullRequestWebhookTicket", () => {
  const webhookTicket = (input: Partial<TicketGitStateInput> = {}) =>
    ({
      id: ticketId("T-84"),
      status: ticketStatus("in_progress"),
      branch: "feat/T-84-pr-webhook-lifecycle",
      pr: null,
      prState: null,
      prDraft: false,
      lastTransitionedPr: null,
      ...input
    }) satisfies TicketGitStateInput

  it("records open and draft pull requests", () => {
    expect(
      planPullRequestWebhookTicket(webhookTicket(), {
        number: 80,
        state: "open",
        draft: true,
        landed: false
      })
    ).toEqual({ pr: 80, prState: "open", prDraft: true })
  })

  it("does not rewrite unchanged open pull request associations", () => {
    expect(
      planPullRequestWebhookTicket(webhookTicket({ pr: 80, prState: "open" }), {
        number: 80,
        state: "open",
        draft: false,
        landed: false
      })
    ).toBeNull()
  })

  it("records closed pull requests", () => {
    expect(
      planPullRequestWebhookTicket(webhookTicket(), {
        number: 80,
        state: "closed",
        draft: false,
        landed: false
      })
    ).toEqual({ pr: 80, prState: "closed", prDraft: false })
  })

  it("records a merge once", () => {
    expect(
      planPullRequestWebhookTicket(webhookTicket(), {
        number: 80,
        state: "merged",
        draft: false,
        landed: true
      })
    ).toEqual({
      pr: 80,
      prState: "merged",
      prDraft: false,
      lastTransitionedPr: 80
    })
    expect(
      planPullRequestWebhookTicket(
        webhookTicket({
          status: ticketStatus("done"),
          pr: 80,
          prState: "merged",
          lastTransitionedPr: 80
        }),
        { number: 80, state: "merged", draft: false, landed: true }
      )
    ).toBeNull()
  })

  it("records a merge into another branch as landed only once it lands", () => {
    const merged = { number: 80, state: "merged" as const, draft: false }
    const pending = webhookTicket({ pr: 80, prState: "merged" })
    expect(
      planPullRequestWebhookTicket(webhookTicket(), {
        ...merged,
        landed: false
      })
    ).toEqual({
      pr: 80,
      prState: "merged",
      prDraft: false,
      lastTransitionedPr: null
    })
    expect(
      planPullRequestWebhookTicket(pending, { ...merged, landed: false })
    ).toBeNull()
    expect(
      planPullRequestWebhookTicket(pending, { ...merged, landed: true })
    ).toEqual({
      pr: 80,
      prState: "merged",
      prDraft: false,
      lastTransitionedPr: 80
    })
    expect(
      planPullRequestWebhookTicket(
        webhookTicket({ pr: 80, prState: "merged", lastTransitionedPr: 80 }),
        { ...merged, landed: false }
      )
    ).toBeNull()
  })

  it("ignores late non-merged events for a merged pull request", () => {
    const ticket = webhookTicket({
      status: ticketStatus("done"),
      pr: 80,
      prState: "merged",
      lastTransitionedPr: 80
    })

    expect(
      planPullRequestWebhookTicket(ticket, {
        number: 80,
        state: "open",
        draft: false,
        landed: false
      })
    ).toBeNull()
    expect(
      planPullRequestWebhookTicket(ticket, {
        number: 80,
        state: "closed",
        draft: false,
        landed: false
      })
    ).toBeNull()
  })
})

describe("planAutomaticBranchLinks", () => {
  const ticket = (
    id: string,
    branch: string | null = null,
    archivedAt?: Date | null
  ) => ({ id: ticketId(id), branch, archivedAt })

  it("links a unique exact ticket token to an unassigned ticket", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12"), ticket("PP-13")],
        new Set(["feat/PP-12-add-button", "bug/PP-13-fix"]),
        "main"
      )
    ).toEqual(
      new Map([
        [ticketId("PP-12"), "feat/PP-12-add-button"],
        [ticketId("PP-13"), "bug/PP-13-fix"]
      ])
    )
  })

  it("skips a branch the ticket ignores", () => {
    expect(
      planAutomaticBranchLinks(
        [
          { ...ticket("PP-12"), ignoredBranches: ["feat/PP-12-spike"] },
          ticket("PP-13")
        ],
        new Set(["feat/PP-12-spike", "bug/PP-13-fix"]),
        "main"
      )
    ).toEqual(new Map([[ticketId("PP-13"), "bug/PP-13-fix"]]))
  })

  it("requires canonical token boundaries and schema-valid ids", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12")],
        new Set([
          "feat/PP-12abc",
          "feat/XPP-12",
          "feat/PP-123",
          "feat/PP-12_invalid"
        ]),
        "main"
      )
    ).toEqual(new Map([[ticketId("PP-12"), "feat/PP-12_invalid"]]))
  })

  it("matches ticket ids case-insensitively", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-18")],
        new Set(["feat/pp-18-test"]),
        "main"
      )
    ).toEqual(new Map([[ticketId("PP-18"), "feat/pp-18-test"]]))

    expect(
      planAutomaticBranchLinks(
        [ticket("OH-18")],
        new Set(["Oh-18/test"]),
        "main"
      )
    ).toEqual(new Map([[ticketId("OH-18"), "Oh-18/test"]]))
  })

  it("does not link a well-formed id that matches no eligible ticket", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-18")],
        new Set([
          "revert-45-fix/dirty-dashboard-navigation",
          "issue-53-project-settings-setup-checklist",
          "chore/ticket-hover-cards"
        ]),
        "main"
      )
    ).toEqual(new Map())
  })

  it("does not confuse a longer key with a shorter one", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("OH-18")],
        new Set(["chore/ohio-18-fix"]),
        "main"
      )
    ).toEqual(new Map())
  })

  it("treats branches differing only by id case as ambiguous", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-18")],
        new Set(["feat/PP-18-first", "feat/pp-18-second"]),
        "main"
      )
    ).toEqual(new Map())
  })

  it("ignores ids that aren't tickets but skips branches naming two tickets", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12"), ticket("PP-13")],
        new Set(["feat/PP-12-and-UNKNOWN-9", "feat/PP-12-PP-13"]),
        "main"
      )
    ).toEqual(new Map([[ticketId("PP-12"), "feat/PP-12-and-UNKNOWN-9"]]))
  })

  it("falls back to the open pull request's title, then its closing keywords", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12"), ticket("PP-13"), ticket("PP-14")],
        new Set(["fix-login", "cleanup", "refactor", "fix-utf-8"]),
        "main",
        new Map([
          ["fix-login", { title: "PP-12: fix login", body: "" }],
          ["cleanup", { title: "Cleanup", body: "Fixes PP-13" }],
          ["refactor", { title: "Refactor", body: "Related to PP-14" }]
        ])
      )
    ).toEqual(
      new Map([
        [ticketId("PP-12"), "fix-login"],
        [ticketId("PP-13"), "cleanup"]
      ])
    )
  })

  it("prefers the branch name over the pull request text", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12"), ticket("PP-13")],
        new Set(["feat/PP-12-login"]),
        "main",
        new Map([["feat/PP-12-login", { title: "PP-13: login", body: "" }]])
      )
    ).toEqual(new Map([[ticketId("PP-12"), "feat/PP-12-login"]]))
  })

  it("skips ambiguous tickets, existing links, archived tickets, and default branch", () => {
    expect(
      planAutomaticBranchLinks(
        [
          ticket("PP-12"),
          ticket("PP-13", "feat/PP-13-existing"),
          ticket("PP-14", null, now)
        ],
        new Set([
          "feat/PP-12-first",
          "feat/PP-12-second",
          "feat/PP-13-existing",
          "feat/PP-13-new",
          "main/PP-14"
        ]),
        "main/PP-14"
      )
    ).toEqual(new Map())
  })

  it("excludes a branch attached to another ticket from candidates", () => {
    expect(
      planAutomaticBranchLinks(
        [ticket("PP-12"), ticket("PP-13", "feat/PP-12-existing")],
        new Set(["feat/PP-12-existing", "feat/PP-12-new"]),
        "main"
      )
    ).toEqual(new Map([[ticketId("PP-12"), "feat/PP-12-new"]]))
  })
})

describe("planClosingBranchLinks", () => {
  it("links every ticket an open pull request closes, even on a branch another ticket has", () => {
    expect(
      planClosingBranchLinks(
        [
          { id: ticketId("PP-12"), branch: "feat/PP-12" },
          { id: ticketId("PP-13"), branch: null },
          { id: ticketId("PP-14"), branch: null },
          { id: ticketId("PP-15"), branch: null, archivedAt: now }
        ],
        "main",
        new Map([
          [
            "feat/PP-12",
            {
              title: "PP-12: login",
              body: "Closes PP-12\nCloses PP-13\nFixes PP-14\nFixes PP-15"
            }
          ]
        ]),
        new Map(),
        new Set(["PP-12", "PP-13", "PP-14", "PP-15"]),
        identity
      )
    ).toEqual(
      new Map([
        [ticketId("PP-13"), "feat/PP-12"],
        [ticketId("PP-14"), "feat/PP-12"]
      ])
    )
  })
})

describe("stacked branches", () => {
  const pr = (branch: string, base: string, overrides = {}) =>
    [
      branch,
      pullRequest({ headRefName: branch, baseRefName: base, ...overrides })
    ] as const

  it("links the bottom of a chain of branches named for one ticket", () => {
    const prs = new Map([
      pr("feat/T-1-ui", "feat/T-1-api"),
      pr("feat/T-1-api", "main")
    ])
    const branches = new Set(["feat/T-1-api", "feat/T-1-ui"])
    const tickets = [{ ...baseTicket }]

    const own = planAutomaticBranchLinks(
      tickets,
      branches,
      "main",
      new Map(),
      prs
    )

    expect(own).toEqual(new Map([[ticketId("T-1"), "feat/T-1-api"]]))
    expect(
      planAutomaticStacks(tickets, own, branches, "main", new Map(), prs)
    ).toEqual(
      new Map([
        [
          ticketId("T-1"),
          [
            {
              branch: "feat/T-1-ui",
              base: "feat/T-1-api",
              pr: 42,
              prState: "open"
            }
          ]
        ]
      ])
    )
  })

  it("leaves branches named for one ticket alone when they don't form a chain", () => {
    expect(
      planAutomaticBranchLinks(
        [{ ...baseTicket }],
        new Set(["feat/T-1-api", "feat/T-1-ui"]),
        "main",
        new Map(),
        new Map([pr("feat/T-1-api", "main"), pr("feat/T-1-ui", "main")])
      )
    ).toEqual(new Map())
  })

  it("stacks branches on a ticket that already has one", () => {
    const linked = {
      ...baseTicket,
      branch: "feat/T-1",
      stack: [{ branch: "api", base: "feat/T-1" }],
      ignoredBranches: ["feat/T-1-spike"]
    }
    const stacks = planAutomaticStacks(
      [linked],
      new Map(),
      new Set([
        "polish",
        "ui",
        "feat/T-1-docs",
        "feat/T-1-spike",
        "feat/T-1-old",
        "unrelated"
      ]),
      "main",
      new Map([
        ["ui", { title: "T-1: checkout UI", body: "" }],
        ["polish", { title: "Polish", body: "Fixes T-1" }]
      ]),
      new Map([
        pr("polish", "ui"),
        pr("ui", "api"),
        pr("feat/T-1-spike", "feat/T-1"),
        pr("feat/T-1-old", "feat/T-1", { state: "closed" }),
        pr("unrelated", "feat/T-1")
      ])
    )

    expect(
      stacks.get(ticketId("T-1"))?.map((layer) => [layer.branch, layer.base])
    ).toEqual([
      ["feat/T-1-docs", undefined],
      ["ui", "api"],
      ["polish", "ui"]
    ])
  })

  it("brings stacked branches up to their pull requests", () => {
    expect(
      planStackPullRequests(
        [
          { branch: "ui", base: "api", pr: 42, prState: "open" },
          { branch: "docs" }
        ],
        raw({
          prByBranch: new Map([
            pr("ui", "feat/T-1", { state: "merged" }),
            pr("docs", "ui", { draft: true, number: 43 })
          ])
        })
      )
    ).toEqual([
      { branch: "ui", base: "feat/T-1", pr: 42, prState: "merged" },
      { branch: "docs", base: "ui", pr: 43, prState: "open", prDraft: true }
    ])
  })
})

describe("pullRequestLanded", () => {
  const at = (iso: string) => DateTime.toDate(DateTime.makeUnsafe(iso))
  const merged = (head: string, base: string, mergedAt: string) =>
    [
      head,
      pullRequest({
        headRefName: head,
        baseRefName: base,
        state: "merged",
        mergedAt: at(mergedAt)
      })
    ] as const
  const landed = (
    head: string,
    prs: ReadonlyArray<readonly [string, GitHub.RawBranchEntry]>
  ) => {
    const prByBranch = new Map(prs)
    const target = prByBranch.get(head)
    if (target === undefined) throw new Error(`no pull request for ${head}`)
    return pullRequestLanded(target, { defaultBranch: "main", prByBranch })
  }

  it.each([
    {
      name: "tries another historical merge when one path never lands",
      history: [
        merged("api", "main", "2026-05-01T10:00:00Z"),
        merged("api", "abandoned", "2026-05-01T11:00:00Z")
      ],
      expected: true
    },
    {
      name: "does not chain through a base merge older than its historical parent",
      history: [
        merged("api", "release", "2026-05-01T11:00:00Z"),
        merged("release", "main", "2026-05-01T10:00:00Z")
      ],
      expected: false
    },
    {
      name: "can revisit a branch through a later merged PR",
      history: [
        merged("api", "ui", "2026-05-01T10:00:00Z"),
        merged("ui", "main", "2026-05-01T11:00:00Z")
      ],
      expected: true
    },
    {
      name: "terminates when merged history forms a cycle without landing",
      history: [
        merged("api", "ui", "2026-05-01T10:00:00Z"),
        merged("ui", "api", "2026-05-01T11:00:00Z")
      ],
      expected: false
    }
  ])("$name", ({ history, expected }) => {
    const child = merged("ui", "api", "2026-05-01T09:00:00Z")[1]
    const mergedPrsByBranch = new Map<
      string,
      ReadonlyArray<GitHub.RawMergedPullRequest>
    >()
    for (const [branch, pr] of history) {
      mergedPrsByBranch.set(branch, [
        ...(mergedPrsByBranch.get(branch) ?? []),
        { ...pr, state: "merged" }
      ])
    }
    expect(
      pullRequestLanded(child, {
        defaultBranch: "main",
        prByBranch: new Map([
          ["ui", child],
          ["api", pullRequest({ headRefName: "api", number: 50 })]
        ]),
        mergedPrsByBranch
      })
    ).toBe(expected)
  })

  it.each([
    {
      name: "a merge into the default branch",
      head: "api",
      prs: [merged("api", "main", "2026-05-01T10:00:00Z")],
      expected: true
    },
    {
      name: "a merge into a branch merged onwards afterwards",
      head: "ui",
      prs: [
        merged("ui", "api", "2026-05-01T09:00:00Z"),
        merged("api", "main", "2026-05-01T10:00:00Z")
      ],
      expected: true
    },
    {
      name: "a merge into a branch that was already merged",
      head: "ui",
      prs: [
        merged("ui", "api", "2026-05-01T11:00:00Z"),
        merged("api", "main", "2026-05-01T10:00:00Z")
      ],
      expected: false
    },
    {
      name: "a merge into a branch merged at the same moment",
      head: "ui",
      prs: [
        merged("ui", "api", "2026-05-01T10:00:00Z"),
        merged("api", "main", "2026-05-01T10:00:00Z")
      ],
      expected: false
    },
    {
      name: "a merge whose merge time is unknown",
      head: "ui",
      prs: [
        [
          "ui",
          pullRequest({
            headRefName: "ui",
            baseRefName: "api",
            state: "merged",
            mergedAt: null
          })
        ] as const,
        merged("api", "main", "2026-05-01T10:00:00Z")
      ],
      expected: false
    },
    {
      name: "a merge into a branch still open",
      head: "ui",
      prs: [
        merged("ui", "api", "2026-05-01T09:00:00Z"),
        ["api", pullRequest({ headRefName: "api" })] as const
      ],
      expected: false
    },
    {
      name: "a merge into a branch with no pull request in view",
      head: "ui",
      prs: [merged("ui", "api", "2026-05-01T09:00:00Z")],
      expected: false
    },
    {
      name: "merges into each other",
      head: "a",
      prs: [
        merged("a", "b", "2026-05-01T09:00:00Z"),
        merged("b", "a", "2026-05-01T10:00:00Z")
      ],
      expected: false
    }
  ])("$name → $expected", ({ head, prs, expected }) => {
    expect(landed(head, prs)).toBe(expected)
  })
})
