import { TicketDetail } from "@pp/shared"
import * as Schema from "effect/Schema"
import { describe, expect, it } from "vitest"

import {
  TicketChange,
  TicketUpdate,
  createsTicket,
  ticketChanges
} from "./ticketChanges"

const ticket = Schema.decodeSync(TicketDetail)({
  id: "PP-1",
  title: "Print recipes",
  status: "in_progress",
  type: "feat",
  priority: "high",
  rank: "a",
  estimate: null,
  due: null,
  flag: null,
  tags: ["core", "web"],
  repoId: null,
  branch: null,
  pr: null,
  prState: null,
  lastTransitionedPr: null,
  gitState: { tag: "no_branch", baseBranch: "main" },
  assignees: ["ada", "grace"],
  parent: null,
  archivedAt: null,
  createdBy: "ada",
  createdAt: "2026-12-29T09:00:00.000Z",
  updatedAt: "2026-12-29T09:00:00.000Z",
  creator: null,
  updater: null,
  body: ""
})

const scope = { orgSlug: "acme", projectSlug: "app" }

const decodeUpdate = Schema.decodeSync(TicketUpdate)

const changes = (update: Partial<typeof TicketUpdate.Encoded>) =>
  ticketChanges(decodeUpdate({ id: "PP-1", ...update }), ticket)

const edited = TicketChange.Plain({ text: "Edited the description" })

describe("ticketChanges", () => {
  it("lists what the agent sent, with the values the ticket ended up with", () => {
    expect(
      changes({
        due: null,
        tags: { add: ["web"] },
        assignees: { add: ["grace"], remove: ["alan"] },
        priority: "high",
        status: "in_progress"
      })
    ).toEqual([
      TicketChange.Status({ slug: "in_progress" }),
      TicketChange.Priority({ priority: "high" }),
      TicketChange.Assigned({ ids: ["grace"] }),
      TicketChange.Unassigned({ ids: ["alan"] }),
      TicketChange.Plain({ text: "Cleared the due date" }),
      TicketChange.Field({ verb: "Set tags to", value: "core, web" })
    ])
  })

  it("names the tasks an edit only ticks off", () => {
    expect(
      changes({
        edits: [
          {
            kind: "replace",
            oldText: "- [ ] Keeps `links`\n- [ ] Moves",
            newText: "- [x] Keeps `links`\n- [ ] Moves"
          }
        ]
      })
    ).toEqual([TicketChange.Checked({ tasks: ["Keeps links"] })])
  })

  it("calls an edit that also rewrites the task a description edit", () => {
    expect(
      changes({
        edits: [
          {
            kind: "replace",
            oldText: "- [ ] Keeps links",
            newText: "- [x] Keeps all links"
          }
        ]
      })
    ).toEqual([edited])
  })

  it("finds no changes when the ticket was only read", () => {
    expect(changes({})).toEqual([])
  })
})

describe("createsTicket", () => {
  it("tells a create from a rename", () => {
    expect(createsTicket({ ...scope, title: "New" })).toBe(true)
    expect(createsTicket({ ...scope, id: "PP-1", title: "New" })).toBe(false)
  })
})
