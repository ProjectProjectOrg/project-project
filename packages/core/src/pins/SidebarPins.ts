import { Db } from "@pp/db"
import { docIndex, docSpace, sidebarPin, ticketIndex } from "@pp/db/schema"
import {
  type CurrentUser,
  type DocId,
  NotFound,
  OrgScope,
  type PersonalViewId,
  type PersonalViewPin,
  type PinKind,
  type PinnedDoc,
  type PinnedSprint,
  type PinOrderKey,
  PinTarget,
  ProjectScope,
  type SharedView,
  SidebarPin,
  type UpdateViewInput,
  type CreatePersonalViewInput,
  ViewDefinition,
  withViewUpdate
} from "@pp/shared"
import { and, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Match from "effect/Match"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
import { generateKeyBetween } from "fractional-indexing"

import * as Access from "../access/Access"
import { canReadOrgDocs } from "../access/docAccess"
import {
  type DocSpace,
  type DocSpaceOwner,
  isSpace,
  projectDocSpace,
  projectIdOf,
  spaceRef
} from "../docs/docSpace"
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
    pinDoc: (
      id: DocId
    ) => Effect.Effect<SidebarPin, NotFound, OrgScope | CurrentUser>
    unpinDoc: (id: DocId) => Effect.Effect<void, never, OrgScope>
  }>
>()("@pp/core/pins/SidebarPins") {}

type PinScope = ProjectScope["Service"]

type PinHome = Readonly<{
  userId: string
  organizationId: string
  projectId: string | null
  slug: string | null
}>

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
  projectId: string | null
  kind: PinKind
  ref: string
  orderKey: string
  definition: unknown
  title: string | null
  status: string | null
  archivedAt: Date | null
  parent: string | null
  docTitle: string | null
  docSpace: DocSpaceOwner | null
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
  compareBytes(a.projectSlug ?? "", b.projectSlug ?? "") ||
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
  scope: Pick<PinHome, "slug">,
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

const inHome = ({ userId, organizationId, projectId }: PinHome) =>
  and(
    eq(sidebarPin.userId, userId),
    eq(sidebarPin.organizationId, organizationId),
    projectId === null
      ? isNull(sidebarPin.projectId)
      : eq(sidebarPin.projectId, projectId)
  )

const whereRow = (home: PinHome, kind: PinKind, ref: string) =>
  and(inHome(home), eq(sidebarPin.kind, kind), eq(sidebarPin.ref, ref))

const resolveOrgDoc = (scope: OrgScope["Service"], row: PinRow) => {
  const { docTitle: title, docSpace: space } = row
  return title === null ||
    space === null ||
    space.kind === "project" ||
    !canReadOrgDocs(scope, space)
    ? Effect.fail(new NotFound())
    : pinOf({ slug: null }, row, row.orderKey, {
        doc: { title, space: { kind: space.kind } }
      })
}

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

  const docOf = (space: DocSpace, id: string) =>
    db
      .select({ title: docIndex.title })
      .from(docIndex)
      .innerJoin(docSpace, eq(docSpace.id, docIndex.spaceId))
      .where(and(isSpace(space), eq(docIndex.docId, id)))
      .limit(1)
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined
            ? Effect.fail(new NotFound())
            : Effect.succeed({
                doc: { title: row.title, space: spaceRef(space) }
              })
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
        doc: ({ ref }) => docOf(projectDocSpace(scope), ref)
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
        docTitle: docIndex.title,
        docSpace: {
          kind: docSpace.kind,
          userId: docSpace.userId,
          projectId: docSpace.projectId
        }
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
          eq(docIndex.organizationId, sidebarPin.organizationId),
          eq(docIndex.docId, sidebarPin.ref)
        )
      )
      .leftJoin(docSpace, eq(docSpace.id, docIndex.spaceId))
      .where(where)
      .pipe(Effect.orDie)

  const topKey = (home: PinHome) =>
    db
      .select({
        orderKey: sql<string | null>`min(${sidebarPin.orderKey} collate "C")`
      })
      .from(sidebarPin)
      .where(inHome(home))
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
          row.docTitle === null || row.docSpace?.projectId !== scope.projectId
            ? Option.none()
            : Option.some({
                doc: {
                  title: row.docTitle,
                  space: spaceRef(projectDocSpace(scope))
                }
              })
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

  const docHome = Effect.fnUntraced(function* (id: DocId) {
    const { userId, organizationId, orgSlug } = yield* OrgScope
    const { space } = yield* access.doc(orgSlug, id)
    return {
      space,
      home: {
        userId,
        organizationId,
        projectId: projectIdOf(space),
        slug: space.kind === "project" ? space.slug : null
      }
    }
  })

  const addPin = Effect.fnUntraced(function* (
    home: PinHome,
    target: PinTarget,
    display: Display
  ) {
    const orderKey = generateKeyBetween(null, yield* topKey(home))
    yield* db
      .insert(sidebarPin)
      .values({
        userId: home.userId,
        organizationId: home.organizationId,
        projectId: home.projectId,
        kind: target._tag,
        ref: target.ref,
        orderKey
      })
      .onConflictDoNothing()
      .pipe(Effect.orDie)
    const [row] = yield* db
      .select({ orderKey: sidebarPin.orderKey })
      .from(sidebarPin)
      .where(whereRow(home, target._tag, target.ref))
      .limit(1)
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    return yield* pinOf(
      home,
      { kind: target._tag, ref: target.ref },
      row.orderKey,
      display
    )
  })

  const setOrder = Effect.fnUntraced(function* (
    home: PinHome,
    kind: PinKind,
    ref: string,
    orderKey: PinOrderKey
  ) {
    const updated = yield* db
      .update(sidebarPin)
      .set({ orderKey })
      .where(whereRow(home, kind, ref))
      .returning({ orderKey: sidebarPin.orderKey })
      .pipe(Effect.orDie)
    if (updated.length === 0) return yield* new NotFound()
    return undefined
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
    const org = yield* OrgScope
    const readable = (yield* access.projectsInOrg()).filter((scope) =>
      scope.permissions.can({ ticket: ["read"] })
    )
    const scopeOf = new Map(readable.map((scope) => [scope.projectId, scope]))
    const rows = yield* selectRows(
      and(
        eq(sidebarPin.userId, org.userId),
        eq(sidebarPin.organizationId, org.organizationId),
        or(
          isNull(sidebarPin.projectId),
          inArray(sidebarPin.projectId, [...scopeOf.keys()])
        )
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
          row.projectId === null
            ? resolveOrgDoc(org, row)
            : resolveRow(scopeOf.get(row.projectId), row, (key) =>
                viewIn(viewsOf.get(row.projectId ?? "") ?? [], key)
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
    return yield* addPin(scope, target, display)
  })

  const pinDoc = Effect.fn("SidebarPins.pinDoc")(function* (id: DocId) {
    const { space, home } = yield* docHome(id)
    return yield* addPin(
      home,
      PinTarget.cases.doc.make({ ref: id }),
      yield* docOf(space, id)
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
      .onConflictDoNothing()
      .pipe(Effect.orDie)
    const [row] = yield* db
      .select({
        orderKey: sidebarPin.orderKey,
        definition: sidebarPin.definition
      })
      .from(sidebarPin)
      .where(whereRow(scope, "personalView", ref))
      .limit(1)
      .pipe(Effect.orDie)
    if (row === undefined) return yield* new NotFound()
    return yield* personalViewPin(
      scope,
      ref,
      row.orderKey,
      yield* orNotFound(decodeDefinition(row.definition))
    )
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
    yield* setOrder(scope, kind, ref, orderKey)
    return yield* pinAt(scope, kind, ref)
  })

  const unpinDoc = Effect.fn("SidebarPins.unpinDoc")(function* (id: DocId) {
    const { userId, organizationId } = yield* OrgScope
    yield* db
      .delete(sidebarPin)
      .where(
        and(
          eq(sidebarPin.userId, userId),
          eq(sidebarPin.organizationId, organizationId),
          eq(sidebarPin.kind, "doc"),
          eq(sidebarPin.ref, id)
        )
      )
      .pipe(Effect.orDie)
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
    unpin,
    pinDoc,
    unpinDoc
  })
})

export const layer = Layer.effect(SidebarPins, make)
