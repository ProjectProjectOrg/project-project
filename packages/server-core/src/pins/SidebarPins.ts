import { Db } from "@pp/db"
import { docIndex, sidebarPin, ticketIndex } from "@pp/db/schema"
import {
  NotFound,
  OrgScope,
  type PersonalViewId,
  type PersonalViewPin,
  type PinKind,
  type PinnedDoc,
  type PinnedSprint,
  type PinOrderKey,
  type PinTarget,
  ProjectScope,
  type SharedView,
  SidebarPin,
  type UpdateViewInput,
  type CreatePersonalViewInput,
  ViewDefinition,
  withViewUpdate
} from "@pp/shared"
import { and, eq, inArray, type SQL, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
import { generateKeyBetween } from "fractional-indexing"

import * as Access from "../access/Access"
import * as GroupDocs from "../groups/GroupDocs"
import type * as Markdown from "../markdown/Markdown"
import * as Views from "../views/Views"

export class SidebarPins extends Context.Service<
  SidebarPins,
  Readonly<{
    list: () => Effect.Effect<ReadonlyArray<SidebarPin>, never, OrgScope>
    pin: (
      target: PinTarget
    ) => Effect.Effect<
      SidebarPin,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    createView: (
      input: CreatePersonalViewInput
    ) => Effect.Effect<PersonalViewPin, NotFound, ProjectScope>
    updateView: (
      id: PersonalViewId,
      input: UpdateViewInput
    ) => Effect.Effect<PersonalViewPin, NotFound, ProjectScope>
    reorder: (
      kind: PinKind,
      ref: string,
      orderKey: PinOrderKey
    ) => Effect.Effect<
      SidebarPin,
      NotFound | Markdown.MarkdownError,
      ProjectScope
    >
    unpin: (
      kind: PinKind,
      ref: string
    ) => Effect.Effect<void, never, ProjectScope>
  }>
>()("@pp/server-core/pins/SidebarPins") {}

type PinScope = ProjectScope["Service"]

type PinnedTicket = Readonly<{
  title: string
  status: string
  archivedAt: Date | null
  parent: string | null
}>

type Display = Readonly<
  | { ticket: PinnedTicket }
  | { sprint: PinnedSprint }
  | { view: ViewDefinition }
  | { doc: PinnedDoc }
>

type PinRow = Readonly<{
  projectId: string
  kind: PinKind
  ref: string
  orderKey: string
  definition: unknown
  title: string | null
  status: string | null
  archivedAt: Date | null
  parent: string | null
  docTitle: string | null
}>

type SharedViewOf = (
  key: string
) => Effect.Effect<Display, NotFound | Markdown.MarkdownError>

const orNotFound = <A>(option: Option.Option<A>) =>
  Effect.fromOption(option).pipe(Effect.mapError(() => new NotFound()))

const decodePin = Schema.decodeUnknownOption(Schema.toType(SidebarPin))
const decodeDefinition = Schema.decodeUnknownOption(ViewDefinition)
const encodeDefinition = Schema.encodeSync(ViewDefinition)

const compareBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const comparePins = (a: SidebarPin, b: SidebarPin) =>
  compareBytes(a.projectSlug, b.projectSlug) ||
  compareBytes(a.orderKey, b.orderKey) ||
  compareBytes(a._tag, b._tag) ||
  compareBytes(a.ref, b.ref)

const viewIn = (views: ReadonlyArray<SharedView>, key: string) =>
  orNotFound(
    Option.fromNullishOr(views.find((view) => view.key === key)).pipe(
      Option.map((view) => ({ view: Struct.omit(view, ["key", "orderKey"]) }))
    )
  )

const pinOf = (
  scope: PinScope,
  pin: Readonly<{ kind: PinKind; ref: string }>,
  orderKey: string,
  display: Display
) =>
  orNotFound(
    decodePin({
      projectSlug: scope.slug,
      _tag: pin.kind,
      ref: pin.ref,
      orderKey,
      ...("ticket" in display
        ? { ticket: { id: pin.ref, ...display.ticket } }
        : display)
    })
  )

const personalViewPin = (
  scope: PinScope,
  ref: string,
  orderKey: string,
  view: ViewDefinition
) =>
  pinOf(scope, { kind: "personalView", ref }, orderKey, { view }).pipe(
    Effect.filterOrFail(
      SidebarPin.isAnyOf(["personalView"]),
      () => new NotFound()
    )
  )

const whereRow = (scope: PinScope, kind: PinKind, ref: string) =>
  and(
    eq(sidebarPin.userId, scope.userId),
    eq(sidebarPin.projectId, scope.projectId),
    eq(sidebarPin.kind, kind),
    eq(sidebarPin.ref, ref)
  )

const make = Effect.gen(function* () {
  const db = yield* Db
  const access = yield* Access.Access
  const groupDocs = yield* GroupDocs.GroupDocs
  const views = yield* Views.Views

  const sprintOf = (scope: PinScope, id: string) =>
    groupDocs.read(scope.orgSlug, scope.slug, id).pipe(
      Effect.flatMap((group) =>
        group.kind === "sprint"
          ? Effect.succeed({
              sprint: {
                id: group.id,
                name: group.name,
                startsAt: group.startsAt,
                endsAt: group.endsAt,
                completedAt: group.completedAt
              }
            })
          : Effect.fail(new NotFound())
      )
    )

  const ticketOf = (scope: PinScope, id: string) =>
    db
      .select({
        title: ticketIndex.title,
        status: ticketIndex.status,
        archivedAt: ticketIndex.archivedAt,
        parent: ticketIndex.parent
      })
      .from(ticketIndex)
      .where(
        and(
          eq(ticketIndex.projectId, scope.projectId),
          eq(ticketIndex.ticketId, id)
        )
      )
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined
            ? Effect.fail(new NotFound())
            : Effect.succeed({ ticket: row })
        )
      )

  const docOf = (scope: PinScope, id: string) =>
    db
      .select({ title: docIndex.title })
      .from(docIndex)
      .where(
        and(eq(docIndex.projectId, scope.projectId), eq(docIndex.docId, id))
      )
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined
            ? Effect.fail(new NotFound())
            : Effect.succeed({ doc: row })
        )
      )

  const sharedViewsIn = (scope: PinScope) =>
    views.list().pipe(Effect.provideService(ProjectScope, scope))

  const sharedViewOf = (scope: PinScope) => (key: string) =>
    Effect.flatMap(sharedViewsIn(scope), (all) => viewIn(all, key))

  const resolve = (scope: PinScope, target: PinTarget) =>
    Match.value(target).pipe(
      Match.tagsExhaustive({
        ticket: ({ ref }) => ticketOf(scope, ref),
        sprint: ({ ref }) => sprintOf(scope, ref),
        view: ({ ref }) => sharedViewOf(scope)(ref),
        doc: ({ ref }) => docOf(scope, ref)
      })
    )

  const selectRows = (where: SQL | undefined) =>
    db
      .select({
        projectId: sidebarPin.projectId,
        kind: sidebarPin.kind,
        ref: sidebarPin.ref,
        orderKey: sidebarPin.orderKey,
        definition: sidebarPin.definition,
        title: ticketIndex.title,
        status: ticketIndex.status,
        archivedAt: ticketIndex.archivedAt,
        parent: ticketIndex.parent,
        docTitle: docIndex.title
      })
      .from(sidebarPin)
      .leftJoin(
        ticketIndex,
        and(
          eq(sidebarPin.kind, "ticket"),
          eq(ticketIndex.projectId, sidebarPin.projectId),
          eq(ticketIndex.ticketId, sidebarPin.ref)
        )
      )
      .leftJoin(
        docIndex,
        and(
          eq(sidebarPin.kind, "doc"),
          eq(docIndex.projectId, sidebarPin.projectId),
          eq(docIndex.docId, sidebarPin.ref)
        )
      )
      .where(where)
      .pipe(Effect.orDie)

  const topKey = (scope: PinScope) =>
    db
      .select({
        orderKey: sql<string | null>`min(${sidebarPin.orderKey} collate "C")`
      })
      .from(sidebarPin)
      .where(
        and(
          eq(sidebarPin.userId, scope.userId),
          eq(sidebarPin.projectId, scope.projectId)
        )
      )
      .pipe(
        Effect.orDie,
        Effect.map(([row]) => row?.orderKey ?? null)
      )

  const displayOf = (
    scope: PinScope,
    row: PinRow,
    sharedView: SharedViewOf
  ) => {
    const byKind = {
      ticket: () =>
        orNotFound(
          row.title === null || row.status === null
            ? Option.none()
            : Option.some({
                ticket: {
                  title: row.title,
                  status: row.status,
                  archivedAt: row.archivedAt,
                  parent: row.parent
                }
              })
        ),
      sprint: () => sprintOf(scope, row.ref),
      view: () => sharedView(row.ref),
      doc: () =>
        orNotFound(
          Option.fromNullishOr(row.docTitle).pipe(
            Option.map((title) => ({ doc: { title } }))
          )
        ),
      personalView: () =>
        orNotFound(
          decodeDefinition(row.definition).pipe(
            Option.map((view) => ({ view }))
          )
        )
    } satisfies Record<
      PinKind,
      () => Effect.Effect<Display, NotFound | Markdown.MarkdownError>
    >
    return byKind[row.kind]()
  }

  const resolveRow = Effect.fnUntraced(function* (
    scope: PinScope | undefined,
    row: PinRow,
    sharedView: SharedViewOf
  ) {
    if (scope === undefined) return yield* new NotFound()
    const display: Display = yield* displayOf(scope, row, sharedView)
    return yield* pinOf(scope, row, row.orderKey, display)
  })

  const pinAt = Effect.fnUntraced(function* (
    scope: PinScope,
    kind: PinKind,
    ref: string
  ) {
    const [row] = yield* selectRows(whereRow(scope, kind, ref))
    if (row === undefined) return yield* new NotFound()
    return yield* resolveRow(scope, row, sharedViewOf(scope))
  })

  const list = Effect.fn("SidebarPins.list")(function* () {
    const { userId } = yield* OrgScope
    const readable = (yield* access.projectsInOrg()).filter((scope) =>
      scope.permissions.can({ ticket: ["read"] })
    )
    if (readable.length === 0) return []
    const scopeOf = new Map(readable.map((scope) => [scope.projectId, scope]))
    const rows = yield* selectRows(
      and(
        eq(sidebarPin.userId, userId),
        inArray(sidebarPin.projectId, [...scopeOf.keys()])
      )
    )
    // Read each project's shared views once, not once per pinned view.
    const withViews = new Set(
      rows.flatMap((row) => (row.kind === "view" ? [row.projectId] : []))
    )
    const viewsOf = new Map(
      yield* Effect.forEach(
        readable.filter((scope) => withViews.has(scope.projectId)),
        (scope) =>
          sharedViewsIn(scope).pipe(
            Effect.orElseSucceed(() => []),
            Effect.map((all) => [scope.projectId, all] as const)
          ),
        { concurrency: 8 }
      )
    )
    const pins = yield* Effect.forEach(
      rows,
      (row) =>
        Effect.option(
          resolveRow(scopeOf.get(row.projectId), row, (key) =>
            viewIn(viewsOf.get(row.projectId) ?? [], key)
          )
        ),
      { concurrency: 8 }
    )
    return pins
      .flatMap((pin) => (Option.isSome(pin) ? [pin.value] : []))
      .toSorted(comparePins)
  })

  const pin = Effect.fn("SidebarPins.pin")(function* (target: PinTarget) {
    const scope = yield* ProjectScope
    const display: Display = yield* resolve(scope, target)
    const orderKey = generateKeyBetween(null, yield* topKey(scope))
    yield* db
      .insert(sidebarPin)
      .values({
        userId: scope.userId,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        kind: target._tag,
        ref: target.ref,
        orderKey
      })
      .onConflictDoNothing({
        target: [
          sidebarPin.userId,
          sidebarPin.projectId,
          sidebarPin.kind,
          sidebarPin.ref
        ]
      })
      .pipe(Effect.orDie)
    const [row] = yield* db
      .select({ orderKey: sidebarPin.orderKey })
      .from(sidebarPin)
      .where(whereRow(scope, target._tag, target.ref))
      .limit(1)
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    return yield* pinOf(
      scope,
      { kind: target._tag, ref: target.ref },
      row.orderKey,
      display
    )
  })

  const createView = Effect.fn("SidebarPins.createView")(function* ({
    id: ref,
    ...view
  }: CreatePersonalViewInput) {
    const scope = yield* ProjectScope
    const orderKey = generateKeyBetween(null, yield* topKey(scope))
    yield* db
      .insert(sidebarPin)
      .values({
        userId: scope.userId,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        kind: "personalView",
        ref,
        orderKey,
        definition: encodeDefinition(view)
      })
      .pipe(Effect.orDie)
    return yield* personalViewPin(scope, ref, orderKey, view)
  })

  const updateView = Effect.fn("SidebarPins.updateView")(function* (
    id: PersonalViewId,
    input: UpdateViewInput
  ) {
    const scope = yield* ProjectScope
    const where = whereRow(scope, "personalView", id)
    const [row] = yield* db
      .select({
        orderKey: sidebarPin.orderKey,
        definition: sidebarPin.definition
      })
      .from(sidebarPin)
      .where(where)
      .limit(1)
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    const view = withViewUpdate(
      yield* orNotFound(decodeDefinition(row.definition)),
      input
    )
    yield* db
      .update(sidebarPin)
      .set({ definition: encodeDefinition(view) })
      .where(where)
      .pipe(Effect.orDie)
    return yield* personalViewPin(scope, id, row.orderKey, view)
  })

  const reorder = Effect.fn("SidebarPins.reorder")(function* (
    kind: PinKind,
    ref: string,
    orderKey: PinOrderKey
  ) {
    const scope = yield* ProjectScope
    const updated = yield* db
      .update(sidebarPin)
      .set({ orderKey })
      .where(whereRow(scope, kind, ref))
      .returning({ orderKey: sidebarPin.orderKey })
      .pipe(Effect.orDie)
    if (updated.length === 0) return yield* new NotFound()
    return yield* pinAt(scope, kind, ref)
  })

  const unpin = Effect.fn("SidebarPins.unpin")(function* (
    kind: PinKind,
    ref: string
  ) {
    const scope = yield* ProjectScope
    yield* db
      .delete(sidebarPin)
      .where(whereRow(scope, kind, ref))
      .pipe(Effect.orDie)
  })

  return SidebarPins.of({
    list,
    pin,
    createView,
    updateView,
    reorder,
    unpin
  })
})

export const layer = Layer.effect(SidebarPins, make)
