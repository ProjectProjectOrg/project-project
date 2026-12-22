import {
  OrgActor,
  TicketId,
  TicketRank,
  TicketStatus,
  TypeKey
} from "@pp/shared"
import { Settings } from "@pp/ui/icons"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import * as Schema from "effect/Schema"
import { describe, expect, it, vi } from "vitest"

import { organizationCommands } from "@/features/organizations/commands"
import { appHotkeys } from "@/lib/appHotkeys"

import {
  runCommand,
  unavailableHotkeys,
  visibleCommands,
  Command,
  type CommandContext,
  type CommandEnv
} from "./commands"

const decodeTicketId = Schema.decodeSync(TicketId)
const decodeStatus = Schema.decodeSync(TicketStatus)

const context: CommandContext = {
  orgSlug: "acme",
  orgName: null,
  orgActor: OrgActor.none,
  projectActor: null,
  projectSlug: null,
  routeProjectSlug: null,
  ticket: null,
  selection: [],
  ticketData: null,
  ticketDetail: null,
  ticketSprint: null,
  ticketSubscribed: null,
  sprint: null,
  view: null,
  viewerId: null,
  canSeeOrgMembers: false,
  canCreateProjects: true,
  hasFeedbackDraft: false,
  canSendFeedback: true,
  t3codeConnected: false,
  canHoldChildren: true,
  project: null,
  tickets: {
    create: true,
    edit: true,
    assign: true,
    schedule: true,
    split: true,
    move: true,
    archive: true,
    delete: true,
    stackBranch: true,
    clearBranch: true,
    planSprints: true
  },
  canManageProject: true
}

const command = (id: string, group: Command["group"], when?: Command["when"]) =>
  Command.page({
    id,
    group,
    label: () => id,
    icon: Settings,
    when,
    page: "theme"
  })

describe("visibleCommands", () => {
  it("orders commands by group and drops those that don't apply", () => {
    const commands = [
      command("log-out", "account"),
      command("backlog", "navigation", (ctx) => ctx.projectSlug !== null),
      command("dashboard", "navigation"),
      command("status", "ticket", (ctx) => ctx.ticket !== null),
      command("theme", "settings")
    ]

    expect(visibleCommands(commands, context).map((c) => c.id)).toEqual([
      "dashboard",
      "theme",
      "log-out"
    ])
    expect(
      visibleCommands(commands, { ...context, projectSlug: "app" }).map(
        (c) => c.id
      )
    ).toEqual(["backlog", "dashboard", "theme", "log-out"])
  })

  it("keeps only bulk ticket commands while several tickets are selected", () => {
    const commands = [
      { ...command("status", "ticket"), bulk: true },
      command("copy-id", "ticket"),
      command("theme", "settings")
    ]
    const tickets = [
      { id: "T-1", title: "a" },
      { id: "T-2", title: "b" }
    ].map(({ id, title }) => ({
      id: decodeTicketId(id),
      title,
      status: decodeStatus("todo"),
      priority: "med" as const,
      type: TypeKey.make("feat"),
      estimate: null,
      due: null,
      tags: [],
      assignees: [],
      flag: null,
      rank: TicketRank.make("a0")
    }))
    expect(
      visibleCommands(commands, { ...context, selection: tickets }).map(
        (c) => c.id
      )
    ).toEqual(["status", "theme"])
  })
})

describe("unavailableHotkeys", () => {
  it("marks a hotkey unavailable only when none of its commands applies", () => {
    const commands = [
      {
        ...command("about", "navigation", (ctx) => ctx.projectSlug !== null),
        hotkey: appHotkeys["nav.about"]
      },
      {
        ...command("flag", "ticket", (ctx) => ctx.ticket !== null),
        hotkey: appHotkeys["tickets.flag"]
      },
      {
        ...command("unflag", "ticket", () => true),
        hotkey: appHotkeys["tickets.flag"]
      }
    ]

    expect([...unavailableHotkeys(commands, context)]).toEqual(["nav.about"])
    expect(
      unavailableHotkeys(commands, { ...context, projectSlug: "app" }).size
    ).toBe(0)
  })
})

describe("org.settings", () => {
  it("opens the current page's settings, not the pointed ticket's project", () => {
    const settings = organizationCommands.find(
      (each) => each.id === "org.settings"
    )
    if (settings === undefined) throw new Error("Missing org.settings")
    const navigate = vi.fn<CommandEnv["navigate"]>()
    const env: CommandEnv = {
      registry: AtomRegistry.make(),
      execute: () => {},
      navigate,
      copy: vi.fn<CommandEnv["copy"]>(),
      open: vi.fn<CommandEnv["open"]>(),
      actOn: vi.fn<CommandEnv["actOn"]>(),
      close: vi.fn<CommandEnv["close"]>()
    }
    runCommand(settings, { ...context, projectSlug: "web" }, env)
    runCommand(
      settings,
      { ...context, projectSlug: "web", routeProjectSlug: "web" },
      env
    )
    expect(navigate.mock.calls).toEqual([
      ["/settings/orgs/acme"],
      ["/settings/orgs/acme/projects/web"]
    ])
  })
})
