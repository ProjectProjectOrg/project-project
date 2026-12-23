import {
  DEFAULT_TICKET_SORT,
  TicketId,
  ProjectScope,
  type TicketDetail,
  type UserSummary,
  extractAttachmentRefs
} from "@pp/shared"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"

import * as Attachments from "../attachments/Attachments"
import * as ProjectGithub from "../github/ProjectGithub"
import { ticketFileBody } from "../markdown/fileContent"
import * as Users from "../users/Users"
import * as TicketDocs from "./TicketDocs"
import * as TicketIndex from "./TicketIndex"
import {
  parentOfEntry,
  documentToDetail,
  visibleDueHistory,
  type GitView,
  type TicketReadError
} from "./ticketPresentation"
import type { TicketProject } from "./ticketProject"

const makeTicketId = Schema.decodeUnknownSync(TicketId)

export type TicketDocumentReader = (
  id: string
) => Effect.Effect<TicketDocs.TicketDocument, TicketReadError>

export class TicketView extends Context.Service<
  TicketView,
  Readonly<{
    gitViewOf: (scope: ProjectScope["Service"]) => Effect.Effect<GitView>
    gitView: Effect.Effect<GitView, never, ProjectScope>
    readTicket: (
      project: TicketProject,
      id: string
    ) => Effect.Effect<TicketDocs.TicketDocument, TicketReadError>
    detailOf: (
      document: TicketDocs.TicketDocument,
      view: GitView,
      branchDeletedAt?: Date | null
    ) => Effect.Effect<TicketDetail, never, ProjectScope>
    childIds: (
      project: TicketProject,
      viewerId: string,
      id: string
    ) => Effect.Effect<ReadonlyArray<string>>
    withMissingAttachments: (
      orgSlug: string,
      detail: TicketDetail,
      commentsRegion: string
    ) => Effect.Effect<TicketDetail>
  }>
>()("@pp/server-core/tickets/TicketView") {}

const make = Effect.gen(function* () {
  const ticketDocs = yield* TicketDocs.TicketDocs
  const projectGithubLinks = yield* ProjectGithub.ProjectGithub
  const attachments = yield* Attachments.Attachments
  const users = yield* Users.Users
  const ticketIndex = yield* TicketIndex.TicketIndex

  const gitViewOf = Effect.fn("TicketView.gitViewOf")(function* (
    scope: ProjectScope["Service"]
  ) {
    if (!scope.permissions.can({ github: ["read"] })) {
      return { integrations: [], visible: false } satisfies GitView
    }
    const integrations = yield* projectGithubLinks
      .integrations()
      .pipe(Effect.provideService(ProjectScope, scope))
    return { integrations, visible: true } satisfies GitView
  })

  const gitView = Effect.flatMap(ProjectScope, gitViewOf)

  const detailOf = Effect.fn("TicketView.detailOf")(function* (
    document: TicketDocs.TicketDocument,
    view: GitView,
    branchDeletedAt: Date | null = null
  ) {
    const found = yield* users.findManyByIds([
      ...new Set([document.createdBy, document.updatedBy])
    ])
    const byId = new Map<string, UserSummary>(
      found.map((user) => [user.id, user])
    )
    const scope = yield* ProjectScope
    const [relations, hierarchy] = yield* Effect.all(
      [
        ticketIndex.relationsOf(scope, document.id),
        document.parent
          ? ticketIndex
              .list(scope, [document.parent])
              .pipe(Effect.map(([entry]) => parentOfEntry(entry)))
          : Effect.succeed(parentOfEntry(undefined))
      ],
      { concurrency: "unbounded" }
    )
    return {
      ...documentToDetail(
        document,
        view,
        byId.get(document.createdBy) ?? null,
        byId.get(document.updatedBy) ?? null,
        hierarchy,
        branchDeletedAt,
        relations
      ),
      ...visibleDueHistory(scope, document)
    }
  })

  const readTicket = Effect.fn("TicketView.readTicket")(function* (
    project: TicketProject,
    id: string
  ) {
    return yield* ticketDocs.read(project.orgSlug, project.slug, id)
  })

  const childIds = Effect.fn("TicketView.childIds")(function* (
    project: TicketProject,
    viewerId: string,
    id: string
  ) {
    const pages = yield* Effect.forEach(
      [false, true],
      (archived) =>
        Effect.gen(function* () {
          const filter = { parent: [makeTicketId(id)], archived }
          const { total } = yield* ticketIndex.count(project, filter, {
            viewerId
          })
          if (total === 0) return []
          const entries = yield* ticketIndex.query(
            project,
            { ...filter, sort: DEFAULT_TICKET_SORT },
            { viewerId, limit: total }
          )
          return entries.map(({ entry }) => entry.id)
        }),
      { concurrency: 2 }
    )
    return pages.flat()
  })

  const withMissingAttachments = Effect.fn("TicketView.withMissingAttachments")(
    function* (orgSlug: string, detail: TicketDetail, commentsRegion: string) {
      const missingAttachments = yield* attachments.missingIds(
        orgSlug,
        extractAttachmentRefs(ticketFileBody(detail.body, commentsRegion))
          .filter((ref) => ref.orgSlug === orgSlug)
          .map((ref) => ref.id)
      )
      return { ...detail, missingAttachments }
    }
  )

  return TicketView.of({
    gitViewOf,
    gitView,
    readTicket,
    detailOf,
    childIds,
    withMissingAttachments
  })
})

export const layer = Layer.effect(TicketView, make)
