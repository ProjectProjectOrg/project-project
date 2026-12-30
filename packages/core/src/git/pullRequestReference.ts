import type { TicketId } from "@pp/shared"
import { closingTicketIdsInText, ticketIdsInText } from "@pp/shared"
import * as Arr from "effect/Array"
import { pipe } from "effect/Function"
import * as Option from "effect/Option"

export type PullRequestTicketSource = "branch" | "title" | "body"

export type PullRequestText = Readonly<{
  branch: string
  title: string
  body: string
}>

export type PullRequestTicketReference = Readonly<{
  source: PullRequestTicketSource
  ticketIds: ReadonlySet<TicketId>
}>

export type PullRequestTicketPick = Readonly<{
  source: PullRequestTicketSource
  ticketId: TicketId
}>

export type ResolveTicketId = (id: TicketId) => TicketId

const resolveAll = (ids: ReadonlySet<TicketId>, resolveId: ResolveTicketId) =>
  new Set([...ids].map(resolveId))

export const pullRequestTicketReferences = (
  pr: PullRequestText,
  resolveId: ResolveTicketId
) =>
  [
    {
      source: "branch",
      ticketIds: resolveAll(ticketIdsInText(pr.branch), resolveId)
    },
    {
      source: "title",
      ticketIds: resolveAll(ticketIdsInText(pr.title), resolveId)
    },
    {
      source: "body",
      ticketIds: resolveAll(closingTicketIdsInText(pr.body), resolveId)
    }
  ] satisfies ReadonlyArray<PullRequestTicketReference>

export const pickPullRequestTicket = (
  references: ReadonlyArray<PullRequestTicketReference>,
  existing: ReadonlySet<string>
) =>
  pipe(
    references,
    Arr.map(({ source, ticketIds }) => ({
      source,
      ticketIds: Arr.filter([...ticketIds], (id) => existing.has(id))
    })),
    Arr.findFirst(({ ticketIds }) => ticketIds.length > 0),
    Option.filter(({ ticketIds }) => ticketIds.length === 1),
    Option.flatMap(({ source, ticketIds }) =>
      Option.map(
        Arr.head(ticketIds),
        (ticketId) => ({ source, ticketId }) satisfies PullRequestTicketPick
      )
    )
  )

export const pullRequestTicketPicks = (
  references: ReadonlyArray<PullRequestTicketReference>,
  existing: ReadonlySet<string>
) => {
  const closingIds = new Set(
    references.flatMap(({ source, ticketIds }) =>
      source === "body" ? [...ticketIds].filter((id) => existing.has(id)) : []
    )
  )
  const owner = Option.toArray(pickPullRequestTicket(references, existing))
  return [
    ...owner.map((pick) => ({
      ...pick,
      closes: closingIds.has(pick.ticketId)
    })),
    ...[...closingIds].flatMap((ticketId) =>
      owner.some((pick) => pick.ticketId === ticketId)
        ? []
        : [{ source: "body" as const, ticketId, closes: true }]
    )
  ]
}
