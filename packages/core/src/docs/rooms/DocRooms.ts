import {
  checkYSession,
  createYDoc,
  describeYRoom,
  getYGeneration,
  MIN_LAYOUT,
  prepareYRoom,
  SEED_LAYOUT,
  UNKNOWN_GENERATION
} from "@lexical/y/server"
import { Db } from "@pp/db"
import { docRoom, docRoomRecord } from "@pp/db/schema"
import {
  DocRoomClientControl,
  DocRoomFrame,
  DocRoomHandshake,
  DocRoomServerControl,
  type DocId,
  type DocRoomSnapshot,
  type NotFound
} from "@pp/shared"
import * as awarenessProtocol from "@y/protocols/awareness"
import * as syncProtocol from "@y/protocols/sync"
import * as Y from "@y/y"
import { and, desc, eq, notInArray, sql } from "drizzle-orm"
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import { SecureRandom } from "effect/crypto"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"

import type * as Markdown from "../../markdown/Markdown"
import { Docs, type DocBody } from "../Docs"
import type { DocOrg, DocSpace } from "../docSpace"

const FLUSH_MS = 1000
const FLUSH_RETRY_MS = 2000
const FILE_CHECK_MS = 2000
const HANDOFFS_KEPT = 5
const SYNCS_PER_CONNECTION = 2
const PRESENCE_MAX_BYTES = 4096
const STATE_MAX_BYTES = 16 * 1024 * 1024
const HISTORY_KEPT_BYTES = 256 * 1024
const HISTORY_QUIET_MS = 24 * 60 * 60 * 1000

export class DocRoomEditor extends Context.Service<
  DocRoomEditor,
  Readonly<{
    seed: (markdown: string) => Effect.Effect<Uint8Array>
    read: (state: Uint8Array) => Effect.Effect<string>
    edit: (
      state: Uint8Array,
      markdown: string,
      author: string
    ) => Effect.Effect<Uint8Array | null>
  }>
>()("@pp/core/docs/rooms/DocRooms/DocRoomEditor") {}

const decodeClientControl = Schema.decodeUnknownOption(DocRoomClientControl)
const decodeHandshake = Schema.decodeUnknownOption(
  Schema.NullOr(DocRoomHandshake)
)
const encodeServerControl = Schema.encodeSync(DocRoomServerControl)

type ServerControl = typeof DocRoomServerControl.Type

export type RoomConnection = Readonly<{
  send: (frame: Uint8Array) => void
  close: (code: number, reason: string) => void
}>

export type RoomMember = Readonly<{
  userId: string
  canWrite: boolean
}>

const decodePresence = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.NullOr(Schema.Struct({ userId: Schema.String })))
)

type Session = {
  readonly member: RoomMember
  readonly connection: RoomConnection
  phase: "waiting" | "bootstrapping" | "stale" | "admitted"
  syncs: number
  presenceClient: number | null
}

type UpdateOrigin = Session | string | null

type Room = {
  readonly key: string
  readonly org: DocOrg
  readonly id: DocId
  readonly doc: Y.Doc
  readonly awareness: awarenessProtocol.Awareness
  readonly incarnation: string
  readonly seedContract: number
  readonly sessions: Set<Session>
  readonly lock: Semaphore.Semaphore
  version: number
  fileHash: string
  base: Uint8Array
  stateBytes: number
  holds: number
  unpersisted: boolean
  unwritten: boolean
  flush: Fiber.Fiber<void> | null
  closed: boolean
}

const frame = (kind: number, write: (encoder: encoding.Encoder) => void) => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kind)
  write(encoder)
  return encoding.toUint8Array(encoder)
}

const controlFrame = (message: ServerControl) =>
  frame(DocRoomFrame.control, (encoder) =>
    encoding.writeVarString(encoder, encodeServerControl(message))
  )

const roomKey = (org: DocOrg, id: DocId) => `${org.organizationId}/${id}`

const snapshotOf = (
  doc: Y.Doc,
  incarnation: string,
  seedContract: number,
  state: Uint8Array
) => {
  const description = describeYRoom(doc, {
    incarnation,
    inherited: false,
    seedContract
  })
  if (
    description.pristine ||
    description.unreadable.length > 0 ||
    description.generation === UNKNOWN_GENERATION ||
    description.layouts === null ||
    description.layouts[0] < MIN_LAYOUT
  )
    return null
  return {
    state,
    generation: description.generation
  } satisfies DocRoomSnapshot
}

const storedSnapshot = (
  state: Uint8Array,
  incarnation: string,
  seedContract: number
) => {
  const doc = createYDoc(state)
  try {
    return snapshotOf(doc, incarnation, seedContract, state)
  } finally {
    doc.destroy()
  }
}

// A stored room as the server serves it, and whether its file changed on
// disk since it was saved.
const fromRow = (
  row: typeof docRoom.$inferSelect,
  body: Readonly<{ content: string; fileHash: string }>
) => {
  const prepared = prepareYRoom(row.state, { incarnation: row.incarnation })
  return {
    state: prepared.changed ? prepared.write.state : row.state,
    incarnation: row.incarnation,
    seedContract: row.seedContract,
    version: row.version,
    fileHash: row.fileHash,
    changedOnDisk: body.fileHash === row.fileHash ? null : body
  }
}

// Worth checking for old history: most docs take up to twice their text, but
// one with many small blocks (a big table) takes more.
const hasOutgrown = (
  row: typeof docRoom.$inferSelect,
  body: DocBody,
  now: number
) =>
  row.fileHash === body.fileHash &&
  now - row.updatedAt.getTime() > HISTORY_QUIET_MS &&
  row.state.byteLength >
    HISTORY_KEPT_BYTES + 4 * Buffer.byteLength(body.content)

export class DocRooms extends Context.Service<
  DocRooms,
  Readonly<{
    join: (
      space: DocSpace,
      id: DocId,
      member: RoomMember,
      connection: RoomConnection
    ) => Effect.Effect<
      Readonly<{
        receive: (frame: Uint8Array) => Effect.Effect<void>
        leave: Effect.Effect<void>
      }>,
      NotFound | Markdown.MarkdownError
    >
    snapshot: (
      space: DocSpace,
      id: DocId
    ) => Effect.Effect<DocRoomSnapshot | null, Markdown.MarkdownError>
    edit: <E>(
      space: DocSpace,
      id: DocId,
      change: (saved: Effect.Effect<string>) => Effect.Effect<string, E>,
      author: string
    ) => Effect.Effect<void, NotFound | Markdown.MarkdownError | E>
  }>
>()("@pp/core/docs/rooms/DocRooms") {}

const make = Effect.gen(function* () {
  const db = yield* Db
  const docs = yield* Docs
  const random = yield* SecureRandom.SecureRandom
  const editor = yield* DocRoomEditor
  const services = yield* Effect.context()
  const fork = Effect.runForkWith(services)
  const rooms = new Map<string, Room>()
  const opening = yield* Semaphore.make(1)

  const applyMarkdown = Effect.fn("DocRooms.applyMarkdown")(function* (
    room: Room,
    markdown: string,
    author: string
  ) {
    const update = yield* editor.edit(room.base, markdown, author)
    if (update === null || room.closed) return
    room.base = Y.mergeUpdates([
      new Uint8Array(room.base),
      new Uint8Array(update)
    ])
    Y.applyUpdate(room.doc, update, author)
  })

  const broadcast = (room: Room, data: Uint8Array, except: UpdateOrigin) => {
    for (const session of room.sessions)
      if (session.phase === "admitted" && session !== except)
        session.connection.send(data)
  }

  const evict = (room: Room, message: ServerControl, reason: string) => {
    room.closed = true
    rooms.delete(room.key)
    for (const session of room.sessions) {
      session.connection.send(controlFrame(message))
      session.connection.close(4000, reason)
    }
    room.sessions.clear()
    room.awareness.destroy()
    room.doc.destroy()
  }

  const persist = Effect.fn("DocRooms.persist")(function* (room: Room) {
    const state = Y.encodeStateAsUpdate(room.doc)
    room.stateBytes = state.byteLength
    const [row] = yield* db
      .update(docRoom)
      .set({
        state,
        version: room.version + 1,
        fileHash: room.fileHash,
        updatedAt: sql`now()`
      })
      .where(
        and(
          eq(docRoom.organizationId, room.org.organizationId),
          eq(docRoom.docId, room.id),
          eq(docRoom.version, room.version)
        )
      )
      .returning({ version: docRoom.version })
      .pipe(Effect.orDie)
    if (row === undefined) return false
    room.version = row.version
    return true
  })

  const takeInFile = Effect.fn("DocRooms.takeInFile")(function* (room: Room) {
    const body = yield* docs.readBody(room.org, room.id)
    if (body.fileHash !== room.fileHash) {
      yield* applyMarkdown(room, body.content, "file")
      room.fileHash = body.fileHash
    }
    return body
  })

  const watchFile = (room: Room) =>
    fork(
      room.lock
        .withPermits(1)(
          Effect.gen(function* () {
            if (room.closed) return
            const known = room.fileHash
            yield* takeInFile(room)
            if (room.fileHash !== known) yield* flushLocked(room)
          })
        )
        .pipe(
          Effect.catchTag("NotFound", () =>
            Effect.sync(() => {
              if (!room.closed) evict(room, { type: "deleted" }, "deleted")
            })
          ),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logError("[DocRooms] file check failed", room.key, cause)
          ),
          Effect.delay(FILE_CHECK_MS),
          Effect.repeat({ while: () => !room.closed })
        )
    )

  const writeBack = Effect.fn("DocRooms.writeBack")(function* (room: Room) {
    const body = yield* takeInFile(room)
    const state = Y.encodeStateAsUpdate(room.doc)
    const markdown = yield* editor.read(state)
    if (markdown !== body.content)
      room.fileHash = (yield* docs.writeBody(
        room.org,
        room.id,
        markdown
      )).fileHash
    room.base = state
  })

  const flushLocked = (room: Room) =>
    Effect.gen(function* () {
      if (room.closed) return
      if (room.unwritten) {
        room.unwritten = false
        const deleted = yield* writeBack(room).pipe(
          Effect.as(false),
          Effect.catchTag("NotFound", () => Effect.succeed(true)),
          Effect.onError(() =>
            Effect.sync(() => {
              room.unwritten = true
            })
          )
        )
        if (deleted) {
          evict(room, { type: "deleted" }, "deleted")
          return
        }
        room.unpersisted = true
      }
      if (!room.unpersisted) return
      room.unpersisted = false
      const current = yield* persist(room).pipe(
        Effect.onError(() =>
          Effect.sync(() => {
            room.unpersisted = true
          })
        )
      )
      if (!current) evict(room, { type: "reload" }, "room-reset")
    })

  const flushNow = (room: Room) => room.lock.withPermits(1)(flushLocked(room))

  const flushLogged = (room: Room) =>
    flushNow(room).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("[DocRooms] flush failed", room.key, cause).pipe(
          Effect.andThen(Effect.sync(() => scheduleFlush(room, FLUSH_RETRY_MS)))
        )
      )
    )

  const closeIfDone = (room: Room) =>
    opening.withPermits(1)(
      Effect.sync(() => {
        if (room.holds > 0 || room.closed || room.unwritten || room.unpersisted)
          return
        room.closed = true
        rooms.delete(room.key)
        room.awareness.destroy()
        room.doc.destroy()
      })
    )

  const scheduleFlush = (room: Room, delay = FLUSH_MS) => {
    if (room.flush !== null) return
    room.flush = fork(
      Effect.sleep(delay).pipe(
        Effect.andThen(
          Effect.sync(() => {
            room.flush = null
          })
        ),
        Effect.andThen(flushLogged(room)),
        Effect.andThen(
          Effect.suspend(() =>
            room.holds > 0 ? Effect.void : closeIfDone(room)
          )
        )
      )
    )
  }

  const storedRoom = (org: DocOrg, id: DocId) =>
    db
      .select()
      .from(docRoom)
      .where(
        and(
          eq(docRoom.organizationId, org.organizationId),
          eq(docRoom.docId, id)
        )
      )
      .pipe(Effect.orDie)

  const seedRoom = Effect.fn("DocRooms.seedRoom")(function* (
    org: DocOrg,
    id: DocId,
    body: Readonly<{ content: string; fileHash: string }>
  ) {
    const state = yield* editor.seed(body.content)
    const incarnation = yield* random.uuidV4()
    const inserted = yield* db
      .insert(docRoom)
      .values({
        organizationId: org.organizationId,
        docId: id,
        state,
        incarnation,
        seedContract: SEED_LAYOUT,
        version: 1,
        fileHash: body.fileHash
      })
      .onConflictDoNothing()
      .returning({ docId: docRoom.docId })
      .pipe(Effect.orDie)
    // Another server seeded it first: serve theirs, so there's one room.
    if (inserted.length === 0) {
      const [row] = yield* storedRoom(org, id)
      if (row !== undefined) return fromRow(row, body)
    }
    return {
      state,
      incarnation,
      seedContract: SEED_LAYOUT,
      version: 1,
      fileHash: body.fileHash,
      changedOnDisk: null
    }
  })

  // Only for a doc nobody has open, inside `opening`. Someone who was offline
  // with unsent edits all this time gets them back to copy in by hand.
  const withoutHistory = Effect.fn("DocRooms.withoutHistory")(function* (
    row: typeof docRoom.$inferSelect,
    body: DocBody
  ) {
    if (!hasOutgrown(row, body, yield* Clock.currentTimeMillis)) return row
    // The file can be behind the stored doc after a failed save.
    const matches = (yield* editor.read(row.state)) === body.content
    const state = matches ? yield* editor.seed(body.content) : row.state
    const rebuild = {
      state,
      incarnation: yield* random.uuidV4(),
      seedContract: SEED_LAYOUT,
      version: row.version + 1
    }
    const [checked] = yield* db
      .update(docRoom)
      .set({
        ...(state.byteLength * 2 < row.state.byteLength ? rebuild : null),
        updatedAt: sql`now()`
      })
      .where(
        and(
          eq(docRoom.organizationId, row.organizationId),
          eq(docRoom.docId, row.docId),
          eq(docRoom.version, row.version)
        )
      )
      .returning()
      .pipe(Effect.orDie)
    return checked ?? row
  })

  const load = Effect.fn("DocRooms.load")(function* (org: DocOrg, id: DocId) {
    const body = yield* docs.readBody(org, id)
    const [row] = yield* storedRoom(org, id)
    if (row === undefined) return yield* seedRoom(org, id, body)
    return fromRow(yield* withoutHistory(row, body), body)
  })

  const open = (org: DocOrg, id: DocId) =>
    opening.withPermits(1)(
      Effect.gen(function* () {
        const key = roomKey(org, id)
        const existing = rooms.get(key)
        if (existing !== undefined) {
          existing.holds++
          return existing
        }
        const loaded = yield* load(org, id)
        const doc = createYDoc(loaded.state)
        const room: Room = {
          key,
          org,
          id,
          doc,
          awareness: new awarenessProtocol.Awareness(doc),
          incarnation: loaded.incarnation,
          seedContract: loaded.seedContract,
          sessions: new Set(),
          lock: yield* Semaphore.make(1),
          version: loaded.version,
          fileHash: loaded.fileHash,
          base: loaded.state,
          stateBytes: loaded.state.byteLength,
          holds: 1,
          unpersisted: false,
          unwritten: false,
          flush: null,
          closed: false
        }
        room.awareness.setLocalState(null)
        doc.on("update", (update: Uint8Array, origin: UpdateOrigin) => {
          broadcast(
            room,
            frame(DocRoomFrame.sync, (encoder) =>
              syncProtocol.writeUpdate(encoder, update)
            ),
            origin
          )
          room.unpersisted = true
          room.unwritten = true
          scheduleFlush(room)
        })
        room.awareness.on(
          "update",
          (
            changes: Readonly<{
              added: number[]
              updated: number[]
              removed: number[]
            }>,
            origin: UpdateOrigin
          ) => {
            const clients = [
              ...changes.added,
              ...changes.updated,
              ...changes.removed
            ]
            broadcast(
              room,
              frame(DocRoomFrame.awareness, (encoder) =>
                encoding.writeVarUint8Array(
                  encoder,
                  awarenessProtocol.encodeAwarenessUpdate(
                    room.awareness,
                    clients
                  )
                )
              ),
              origin
            )
          }
        )
        if (loaded.changedOnDisk !== null) {
          yield* applyMarkdown(room, loaded.changedOnDisk.content, "file")
          room.fileHash = loaded.changedOnDisk.fileHash
          room.unwritten = false
        }
        rooms.set(key, room)
        watchFile(room)
        return room
      })
    )

  const flushAtOnce = (room: Room) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        if (room.flush !== null) {
          yield* Fiber.interrupt(room.flush)
          room.flush = null
        }
        yield* flushLogged(room)
      })
    )

  const release = (room: Room) =>
    Effect.gen(function* () {
      room.holds--
      if (room.holds > 0 || room.closed) return
      yield* flushAtOnce(room)
      yield* closeIfDone(room)
    })

  const admit = (room: Room, session: Session) => {
    session.phase = "admitted"
    session.connection.send(
      frame(DocRoomFrame.sync, (encoder) =>
        syncProtocol.writeSyncStep1(encoder, room.doc)
      )
    )
    const others = [...room.awareness.getStates().keys()]
    if (others.length > 0)
      session.connection.send(
        frame(DocRoomFrame.awareness, (encoder) =>
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(room.awareness, others)
          )
        )
      )
  }

  const handshake = (
    room: Room,
    session: Session,
    offered: Option.Option<typeof DocRoomHandshake.Type | null>
  ) => {
    const verdict = Option.match(offered, {
      onNone: () => "refuse-layout" as const,
      onSome: (client) =>
        checkYSession(
          describeYRoom(room.doc, {
            incarnation: room.incarnation,
            inherited: false,
            seedContract: room.seedContract
          }),
          client
        ).verdict
    })
    session.connection.send(
      controlFrame({
        type: "verdict",
        verdict,
        generation: getYGeneration(room.doc, room.incarnation),
        canWrite: session.member.canWrite
      })
    )
    if (verdict === "admit") admit(room, session)
    else if (verdict === "bootstrap") session.phase = "bootstrapping"
    else if (verdict === "stale") session.phase = "stale"
    else session.connection.close(4001, verdict)
  }

  const storeHandoff = Effect.fn("DocRooms.storeHandoff")(function* (
    room: Room,
    session: Session,
    text: string,
    state: Uint8Array
  ) {
    yield* db
      .insert(docRoomRecord)
      .values({
        organizationId: room.org.organizationId,
        docId: room.id,
        userId: session.member.userId,
        generation: null,
        text,
        state
      })
      .pipe(Effect.orDie)
    const own = and(
      eq(docRoomRecord.organizationId, room.org.organizationId),
      eq(docRoomRecord.docId, room.id),
      eq(docRoomRecord.userId, session.member.userId)
    )
    yield* db
      .delete(docRoomRecord)
      .where(
        and(
          own,
          notInArray(
            docRoomRecord.id,
            db
              .select({ id: docRoomRecord.id })
              .from(docRoomRecord)
              .where(own)
              .orderBy(desc(docRoomRecord.receivedAt))
              .limit(HANDOFFS_KEPT)
          )
        )
      )
      .pipe(Effect.orDie)
    session.connection.send(controlFrame({ type: "handoff-stored" }))
  })

  const fits = (room: Room, update: Uint8Array) => {
    if (room.stateBytes + update.byteLength <= STATE_MAX_BYTES) return true
    room.stateBytes = Y.encodeStateAsUpdate(room.doc).byteLength
    return (
      room.stateBytes + update.byteLength <= STATE_MAX_BYTES ||
      Y.decodeUpdate(update).structs.length === 0
    )
  }

  const receiveSync = (
    room: Room,
    session: Session,
    decoder: decoding.Decoder
  ) => {
    const kind = decoding.readVarUint(decoder)
    if (kind === syncProtocol.messageYjsSyncStep1) {
      session.syncs++
      if (session.syncs > SYNCS_PER_CONNECTION) {
        session.connection.close(4004, "too-many-syncs")
        return
      }
      session.connection.send(
        frame(DocRoomFrame.sync, (encoder) =>
          syncProtocol.writeSyncStep2(
            encoder,
            room.doc,
            decoding.readVarUint8Array(decoder)
          )
        )
      )
      return
    }
    if (session.phase !== "admitted" || !session.member.canWrite) return
    const update = decoding.readVarUint8Array(decoder)
    try {
      if (!fits(room, update)) {
        session.connection.send(controlFrame({ type: "doc-full" }))
        session.connection.close(4005, "doc-full")
        return
      }
      room.stateBytes += update.byteLength
      Y.applyUpdate(room.doc, update, session)
    } catch {
      session.connection.send(controlFrame({ type: "reload" }))
      session.connection.close(4002, "unreadable-update")
    }
  }

  const receive = (room: Room, session: Session, data: Uint8Array) =>
    Effect.suspend(() => {
      if (room.closed) return Effect.void
      const decoder = decoding.createDecoder(data)
      const kind = decoding.readVarUint(decoder)
      if (kind === DocRoomFrame.control) {
        const message = decodeClientControl(decoding.readVarString(decoder))
        if (Option.isNone(message)) return Effect.void
        if (message.value.type === "handshake") {
          if (session.phase !== "admitted")
            handshake(room, session, decodeHandshake(message.value.handshake))
          return Effect.void
        }
        if (session.phase !== "stale" || !session.member.canWrite)
          return Effect.void
        session.phase = "waiting"
        return storeHandoff(
          room,
          session,
          message.value.text,
          message.value.state
        )
      }
      if (session.phase === "waiting" || session.phase === "stale")
        return Effect.void
      if (kind === DocRoomFrame.sync) receiveSync(room, session, decoder)
      if (kind === DocRoomFrame.awareness && session.phase === "admitted") {
        const update = decoding.readVarUint8Array(decoder)
        if (update.byteLength > PRESENCE_MAX_BYTES) return Effect.void
        const changes = new decoding.Decoder(update)
        if (decoding.readVarUint(changes) !== 1) return Effect.void
        const client = decoding.readVarUint(changes)
        decoding.readVarUint(changes)
        const state = decodePresence(decoding.readVarString(changes))
        const owned =
          Option.isSome(state) &&
          (state.value === null
            ? session.presenceClient === client
            : state.value.userId === session.member.userId &&
              (session.presenceClient ?? client) === client) &&
          ![...room.sessions].some(
            (other) => other !== session && other.presenceClient === client
          )
        if (!owned) return Effect.void
        session.presenceClient = client
        awarenessProtocol.applyAwarenessUpdate(room.awareness, update, session)
      }
      return Effect.void
    }).pipe(
      Effect.catchDefect(() =>
        Effect.sync(() => session.connection.close(4003, "malformed-frame"))
      )
    )

  const join = Effect.fn("DocRooms.join")(function* (
    space: DocSpace,
    id: DocId,
    member: RoomMember,
    connection: RoomConnection
  ) {
    yield* docs.ensureIn(space, id)
    const room = yield* open(space, id)
    const session: Session = {
      member,
      connection,
      phase: "waiting",
      syncs: 0,
      presenceClient: null
    }
    room.sessions.add(session)
    return {
      receive: (data: Uint8Array) => receive(room, session, data),
      leave: Effect.suspend(() => {
        room.sessions.delete(session)
        if (!room.closed && session.presenceClient !== null)
          awarenessProtocol.removeAwarenessStates(
            room.awareness,
            [session.presenceClient],
            null
          )
        return release(room)
      })
    }
  })

  const liveSnapshot = (org: DocOrg, id: DocId) => {
    const live = rooms.get(roomKey(org, id))
    return live !== undefined && !live.closed
      ? snapshotOf(
          live.doc,
          live.incarnation,
          live.seedContract,
          Y.encodeStateAsUpdate(live.doc)
        )
      : undefined
  }

  // A stored room whose file changed on disk is still the doc when its text
  // matches the file's body (rooms saved before the hash covered only the
  // body, or a change outside the body): take the new hash and serve it.
  const storedFor = Effect.fn("DocRooms.storedFor")(function* (
    org: DocOrg,
    id: DocId,
    row: Readonly<{
      state: Uint8Array
      incarnation: string
      seedContract: number
      fileHash: string
    }>,
    body: DocBody
  ) {
    if (body.fileHash !== row.fileHash) {
      if ((yield* editor.read(row.state)) !== body.content) return null
      yield* db
        .update(docRoom)
        .set({ fileHash: body.fileHash })
        .where(
          and(
            eq(docRoom.organizationId, org.organizationId),
            eq(docRoom.docId, id),
            eq(docRoom.fileHash, row.fileHash)
          )
        )
        .pipe(Effect.orDie)
    }
    return storedSnapshot(row.state, row.incarnation, row.seedContract)
  })

  const snapshot = Effect.fn("DocRooms.snapshot")(function* (
    space: DocSpace,
    id: DocId
  ) {
    const isHere = yield* docs.ensureIn(space, id).pipe(
      Effect.as(true),
      Effect.catchTag("NotFound", () => Effect.succeed(false))
    )
    if (!isHere) return null
    const live = liveSnapshot(space, id)
    if (live !== undefined) return live
    const [existing] = yield* storedRoom(space, id)
    if (existing !== undefined) {
      const body = yield* docs
        .readBody(space, id)
        .pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)))
      if (body === null) return null
      if (!hasOutgrown(existing, body, yield* Clock.currentTimeMillis))
        return yield* storedFor(space, id, existing, body)
    }
    return yield* opening.withPermits(1)(
      Effect.gen(function* () {
        const reopened = liveSnapshot(space, id)
        if (reopened !== undefined) return reopened
        const body = yield* docs
          .readBody(space, id)
          .pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)))
        if (body === null) return null
        const [row] = yield* storedRoom(space, id)
        if (row !== undefined)
          return yield* storedFor(
            space,
            id,
            yield* withoutHistory(row, body),
            body
          )
        const seeded = yield* seedRoom(space, id, body)
        return storedSnapshot(
          seeded.state,
          seeded.incarnation,
          seeded.seedContract
        )
      })
    )
  })

  const edit = <E>(
    space: DocSpace,
    id: DocId,
    change: (saved: Effect.Effect<string>) => Effect.Effect<string, E>,
    author: string
  ) =>
    Effect.gen(function* () {
      yield* docs.ensureIn(space, id)
      const room = yield* open(space, id)
      yield* Effect.gen(function* () {
        yield* room.lock.withPermits(1)(
          Effect.flatMap(
            change(Effect.suspend(() => editor.read(room.base))),
            (markdown) => applyMarkdown(room, markdown, author)
          )
        )
        yield* flushAtOnce(room)
      }).pipe(Effect.ensuring(release(room)))
    }).pipe(Effect.withSpan("DocRooms.edit"))

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...rooms.values()], flushLogged, { discard: true })
  )

  return DocRooms.of({ join, snapshot, edit })
})

export const layer = Layer.effect(DocRooms, make)
