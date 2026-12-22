import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Registry from "effect/reactivity/AtomRegistry"

import { project, projectRequest } from "@/features/projects/atoms/projects"
import {
  statusesFor,
  statusesRequest
} from "@/features/projects/atoms/projectStatuses"
import {
  dueSoonScope,
  myTicketBoard,
  myTickets,
  myTicketsByProject,
  myTicketsByProjectRequest,
  myTicketsRequest,
  type MyTicketsByProjectValue,
  type MyTicketsScope,
  type OrgTicketsValue
} from "@/features/tickets/atoms/myTickets"

const projectSlugsOf = (
  lists: ReadonlyArray<Option.Option<OrgTicketsValue>>,
  byProject: Option.Option<MyTicketsByProjectValue>
) =>
  new Set([
    ...lists.flatMap((value) =>
      Option.isSome(value)
        ? value.value.tickets.map(({ project }) => project.slug)
        : []
    ),
    ...(Option.isSome(byProject)
      ? byProject.value.groups.map(({ project }) => project.slug)
      : [])
  ])

export const preloadMyTickets = (
  registry: Registry.AtomRegistry,
  orgSlug: string,
  scope: MyTicketsScope,
  view: "list" | "board",
  grouping: "project" | "status" | "none"
) => {
  warmMyTickets(registry, orgSlug, scope, view, grouping)
  registry.mount(myTicketBoard(myTicketsRequest(orgSlug)))()
  const projects = Effect.all(
    [
      Registry.getResult(registry, myTickets(myTicketsRequest(orgSlug))).pipe(
        Effect.option
      ),
      Registry.getResult(
        registry,
        myTicketsByProject(myTicketsByProjectRequest(orgSlug))
      ).pipe(Effect.option)
    ],
    { concurrency: "unbounded" }
  ).pipe(
    Effect.map(([mine, byProject]) => {
      for (const slug of projectSlugsOf([mine], byProject)) {
        registry.mount(project(projectRequest(orgSlug, slug)))()
        registry.mount(statusesFor(statusesRequest(orgSlug, slug)))()
      }
    })
  )
  void Effect.runPromise(projects)
}

export const warmMyTickets = (
  registry: Registry.AtomRegistry,
  orgSlug: string,
  scope: MyTicketsScope,
  view: "list" | "board",
  grouping: "project" | "status" | "none"
) => {
  const sectioned = view === "list" && grouping !== "none"
  if (sectioned)
    registry.mount(myTickets(myTicketsRequest(orgSlug, dueSoonScope(scope))))()
  const listed = sectioned ? { ...scope, due: "rest" as const } : scope
  const read =
    view === "list" && grouping === "project"
      ? Registry.getResult(
          registry,
          myTicketsByProject(myTicketsByProjectRequest(orgSlug, listed))
        )
      : view === "list" && grouping === "none"
        ? Registry.getResult(
            registry,
            myTickets(myTicketsRequest(orgSlug, scope))
          )
        : Registry.getResult(
            registry,
            myTicketBoard(myTicketsRequest(orgSlug, listed))
          )
  void Effect.runPromise(read.pipe(Effect.ignore))
}
