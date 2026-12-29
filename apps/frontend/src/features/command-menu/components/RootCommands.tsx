import { useAtomValue } from "@effect/atom-react"
import { isEpic, TicketId } from "@pp/shared"
import { FolderKanban, Plus, Search } from "@pp/ui/icons"
import { useParams } from "@tanstack/react-router"
import * as Result from "effect/reactivity/AsyncResult"
import * as Schema from "effect/Schema"
import { useState } from "react"

import { commandItem } from "@/features/command-menu/lib/commandItem"
import { useDocCommandItems } from "@/features/docs/hooks/useDocCommandItems"
import type { DocSearch } from "@/features/docs/lib/docLink"
import {
  projectsFor,
  projectsRequest
} from "@/features/projects/atoms/projects"
import { newTicketRequest } from "@/features/tickets/atoms/createTicket"
import { EpicTag } from "@/features/tickets/components/EpicTag"
import { TicketStatusIcon } from "@/features/tickets/components/ticket-marks/TicketStatusIcon"
import {
  TicketPeek,
  TicketPrefetch
} from "@/features/tickets/components/TicketPeek"
import { useTicketCommandSearch } from "@/features/tickets/hooks/useTicketCommandSearch"
import {
  ticketCommandValue,
  ticketItem,
  type TicketTarget
} from "@/features/tickets/lib/ticketCommandTargets"
import { m } from "@/paraglide/messages"

import { useRecentCommands } from "../hooks/useRecentCommands"
import type { CommandPageProps } from "../lib/commandPages"
import {
  runCommand,
  visibleCommands,
  Command,
  type CommandContext
} from "../lib/commands"
import { recentFirst } from "../lib/recentCommands"
import { CommandFrame, type CommandFrameItem } from "./CommandFrame"

type LinkTarget = Readonly<{ to: string; search?: DocSearch }>

const PROJECT_VALUE = "open-project:"
const isTicketId = Schema.is(TicketId)
const PREFETCH_AROUND = 2

function useProjectSearchTargets(orgSlug: string, current: string | null) {
  const result = useAtomValue(projectsFor(projectsRequest(orgSlug)))
  return Result.isSuccess(result)
    ? result.value.filter((project) => project.slug !== current)
    : []
}

const isContextTicket = (
  self: CommandContext["ticket"],
  target: TicketTarget
) =>
  self !== null &&
  target.id === self.ticketId &&
  target.projectSlug === self.slug

function useSprintToCreateIn(sprint: CommandContext["sprint"]) {
  const params = useParams({ strict: false })
  return sprint !== null &&
    sprint.sprint.completedAt === null &&
    params.groupId === sprint.sprint.id
    ? sprint.sprint.id
    : undefined
}

function useIsOnTicketPage(self: CommandContext["ticket"]) {
  const params = useParams({ strict: false })
  return (
    self !== null && params.id === self.ticketId && params.slug === self.slug
  )
}

export function RootCommands({
  context,
  chip,
  onBack,
  env,
  commands,
  initialSearch,
  initialFocus,
  prewarm
}: CommandPageProps &
  Readonly<{
    commands: ReadonlyArray<Command>
    initialSearch: string
    initialFocus: string | null
    prewarm: boolean
  }>) {
  const [search, setSearch] = useState(initialSearch)
  const [recentIds, rememberCommand] = useRecentCommands()
  const { recent, found } = useTicketCommandSearch(context, search, prewarm)
  const projects = useProjectSearchTargets(context.orgSlug, context.projectSlug)
  const docs = useDocCommandItems(context, search)
  const self = context.ticket
  const onOwnPage = useIsOnTicketPage(self)
  const createIn = useSprintToCreateIn(context.sprint)
  const tickets = [...recent, ...found].filter(
    (target) => !(onOwnPage && isContextTicket(self, target))
  )
  const ticketsByValue = new Map(
    tickets.map((target) => [ticketCommandValue(target), target])
  )
  const targets = new Map<string, LinkTarget>([
    ...tickets.map(
      (target) =>
        [
          ticketCommandValue(target),
          {
            to: `/orgs/${context.orgSlug}/projects/${target.projectSlug}/tickets/${target.id}`
          }
        ] as const
    ),
    ...projects.map(
      (project) =>
        [
          `${PROJECT_VALUE}${project.slug}`,
          { to: `/orgs/${context.orgSlug}/projects/${project.slug}` }
        ] as const
    ),
    ...docs.map(({ item, target }) => [item.value, target] as const)
  ])
  const visible = visibleCommands(commands, context).filter(
    (command) => command.listed !== "never"
  )
  const byId = new Map(visible.map((command) => [command.id, command]))
  const ordered = recentFirst(visible, recentIds)
  const items: ReadonlyArray<CommandFrameItem> = [
    ...ordered.recent.map((command) =>
      search.trim() === ""
        ? {
            ...commandItem(command, context),
            group: m.chrome_command_menu_group_recent(),
            searchOnly: false
          }
        : commandItem(command, context)
    ),
    ...ordered.rest.map((command) => commandItem(command, context)),
    ...projects.map((project) => ({
      value: `${PROJECT_VALUE}${project.slug}`,
      label: project.name,
      icon: FolderKanban,
      group: m.chrome_command_menu_group_projects(),
      searchOnly: true,
      enterLabel: m.chrome_command_menu_open_project()
    })),
    ...tickets.map((target) => ({
      ...ticketItem(target, m.chrome_command_menu_group_results(), {
        inSearch: true
      }),
      leading: (
        <TicketStatusIcon
          status={target.status}
          orgSlug={context.orgSlug}
          slug={target.projectSlug}
          className="size-4"
        />
      ),
      aside: isEpic(target) ? (
        <EpicTag orgSlug={context.orgSlug} slug={target.projectSlug} />
      ) : undefined,
      actionable: !isContextTicket(self, target),
      enterLabel: m.chrome_command_menu_open_ticket()
    })),
    ...docs.map(({ item }) => item)
  ]
  return (
    <CommandFrame
      chip={chip}
      placeholder={m.chrome_command_menu_placeholder()}
      onBack={onBack}
      items={items}
      initialSearch={initialSearch}
      empty={
        search.trim() !== "" &&
        context.projectSlug !== null &&
        context.tickets.create
          ? {
              icon: Search,
              title: m.chrome_command_menu_empty_title({
                query: search.trim()
              }),
              description: m.tickets_command_create_from_search_body(),
              action: {
                label: m.tickets_command_create_from_search({
                  title: search.trim()
                }),
                icon: Plus,
                run: () => {
                  env.registry.set(newTicketRequest, {
                    orgSlug: context.orgSlug,
                    projectSlug: context.projectSlug,
                    title: search.trim(),
                    sprint: createIn
                  })
                  env.open("createTicket")
                }
              }
            }
          : undefined
      }
      initialFocus={initialFocus}
      searchFooter
      fixedHeight
      renderPeek={(value) => {
        const target = ticketsByValue.get(value)
        if (target === undefined || !isTicketId(target.id)) return null
        const index = tickets.indexOf(target)
        return (
          <TicketPeek
            ticketId={target.id}
            prefetch={tickets
              .slice(
                Math.max(0, index - PREFETCH_AROUND),
                index + PREFETCH_AROUND + 1
              )
              .flatMap((ticket) =>
                ticket !== target &&
                ticket.projectSlug === target.projectSlug &&
                isTicketId(ticket.id)
                  ? [ticket.id]
                  : []
              )}
            scope={{
              orgSlug: context.orgSlug,
              slug: target.projectSlug,
              members: context.project?.members ?? []
            }}
          />
        )
      }}
      warmPeek={(value) => {
        const target = ticketsByValue.get(value)
        return target === undefined || !isTicketId(target.id) ? null : (
          <TicketPrefetch
            ticketId={target.id}
            scope={{ orgSlug: context.orgSlug, slug: target.projectSlug }}
          />
        )
      }}
      onSearchChange={setSearch}
      onActOn={(item) => {
        const target = ticketsByValue.get(item.value)
        if (target === undefined || !isTicketId(target.id)) return false
        if (isContextTicket(self, target)) return false
        env.actOn(
          {
            orgSlug: context.orgSlug,
            slug: target.projectSlug,
            ticketId: target.id
          },
          { search, value: item.value }
        )
        return true
      }}
      onSelect={(item) => {
        const target = targets.get(item.value)
        if (target !== undefined) {
          env.navigate(target.to, target.search)
          env.close()
          return
        }
        const command = byId.get(item.value)
        if (command === undefined) return
        rememberCommand(command.id)
        runCommand(command, context, {
          ...env,
          open: (page) => env.open(page, { search, value: item.value })
        })
      }}
    />
  )
}
