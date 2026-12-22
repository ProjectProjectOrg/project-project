import {
  buildEditorFromExtensions,
  getExtensionDependencyFromEditor
} from "@lexical/extension"
import { $isListItemNode, $isListNode } from "@lexical/list"
import {
  $convertFromMarkdownString,
  $convertToMarkdownString
} from "@lexical/mdast"
import { createYDoc, yCollab, YCollabExtension } from "@lexical/y"
import {
  checkYSession,
  createYDoc as createServerYDoc,
  describeYRoom,
  getYGeneration,
  SEED_LAYOUT
} from "@lexical/y/server"
import {
  DOC_SCHEMA_VERSION,
  DocNodesExtension
} from "@pp/editor-schema/doc-nodes"
import {
  DocRoomClientControl,
  DocRoomFrame,
  DocRoomHandshake,
  DocRoomServerControl,
  type DocRoomSnapshot
} from "@pp/shared"
import * as syncProtocol from "@y/protocols/sync"
import * as Y from "@y/y"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
  $isTextNode,
  defineExtension
} from "lexical"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import { afterEach, describe, expect, it } from "vitest"

import { connectDocRoom, type DocRoomStatus } from "./docRoomConnection"

const decodeClientControl = Schema.decodeUnknownOption(DocRoomClientControl)
const decodeHandshake = Schema.decodeUnknownOption(DocRoomHandshake)
const encodeServerControl = Schema.encodeSync(DocRoomServerControl)

const frame = (kind: number, write: (encoder: encoding.Encoder) => void) => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kind)
  write(encoder)
  return new Uint8Array(encoding.toUint8Array(encoder))
}

const controlFrame = (message: typeof DocRoomServerControl.Type) =>
  frame(DocRoomFrame.control, (encoder) =>
    encoding.writeVarString(encoder, encodeServerControl(message))
  )

const createRoom = (
  initialMarkdown: string,
  incarnation = "test-incarnation-1"
) => {
  const doc = createServerYDoc()
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "@pp/test-server-room",
      namespace: "TestServerRoom",
      onError: (error) => {
        throw error
      },
      $initialEditorState: () => {
        $convertFromMarkdownString(initialMarkdown)
        const root = $getRoot()
        if (root.isEmpty()) root.append($createParagraphNode())
      },
      dependencies: [
        DocNodesExtension,
        yCollab({
          doc,
          schemaVersion: DOC_SCHEMA_VERSION,
          synced: true,
          onStatus: () => {}
        })
      ]
    })
  )
  const snapshot = () =>
    ({
      state: Y.encodeStateAsUpdate(doc),
      generation: getYGeneration(doc, incarnation)
    }) satisfies DocRoomSnapshot
  const read = () => editor.read(() => $convertToMarkdownString())

  return {
    doc,
    editor,
    incarnation,
    snapshot,
    read,
    dispose: () => {
      editor.dispose()
      doc.destroy()
    }
  }
}

type FakeSocket = Readonly<{
  open: () => void
  close: () => void
}>

type FakeEvent = Readonly<{ data?: ArrayBuffer }>

const installFakeWebSocket = (
  room: ReturnType<typeof createRoom>,
  options: Readonly<{ canWrite?: boolean; full?: boolean }> = {}
) => {
  const canWrite = options.canWrite ?? true
  const original = globalThis.WebSocket
  const sockets: Array<FakeSocket> = []
  const handoffs: Array<Readonly<{ text: string; state: Uint8Array }>> = []

  class FakeWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3

    readyState = 0
    binaryType = "arraybuffer"
    private phase: "waiting" | "bootstrapping" | "stale" | "admitted" =
      "waiting"
    private readonly listeners = new Map<
      string,
      Set<(event: FakeEvent) => void>
    >()

    constructor(_url: string) {
      sockets.push({
        open: () => {
          this.readyState = 1
          this.emit("open", {})
        },
        close: () => {
          this.readyState = 3
          this.emit("close", {})
        }
      })
    }

    addEventListener(type: string, fn: (event: FakeEvent) => void) {
      const set = this.listeners.get(type) ?? new Set()
      set.add(fn)
      this.listeners.set(type, set)
    }

    removeEventListener(type: string, fn: (event: FakeEvent) => void) {
      this.listeners.get(type)?.delete(fn)
    }

    private emit(type: string, event: FakeEvent) {
      for (const fn of this.listeners.get(type) ?? []) fn(event)
    }

    private deliver(bytes: Uint8Array) {
      const copy = new Uint8Array(bytes)
      this.emit("message", { data: copy.buffer })
    }

    send(data: Uint8Array) {
      const decoder = decoding.createDecoder(data)
      const kind = decoding.readVarUint(decoder)
      if (kind === DocRoomFrame.control) {
        const message = decodeClientControl(decoding.readVarString(decoder))
        if (Option.isNone(message)) return
        if (message.value.type === "handoff") {
          if (this.phase !== "stale" || !canWrite) return
          this.phase = "waiting"
          handoffs.push({
            text: message.value.text,
            state: message.value.state
          })
          this.deliver(controlFrame({ type: "handoff-stored" }))
          return
        }
        const decoded =
          message.value.handshake === null
            ? Option.some(null)
            : decodeHandshake(message.value.handshake)
        const verdict = Option.match(decoded, {
          onNone: () => "refuse-layout" as const,
          onSome: (client) =>
            checkYSession(
              describeYRoom(room.doc, {
                incarnation: room.incarnation,
                inherited: false,
                seedContract: SEED_LAYOUT
              }),
              client
            ).verdict
        })
        if (verdict === "admit") this.phase = "admitted"
        else if (verdict === "bootstrap") this.phase = "bootstrapping"
        else if (verdict === "stale") this.phase = "stale"
        this.deliver(
          controlFrame({
            type: "verdict",
            verdict,
            generation: getYGeneration(room.doc, room.incarnation),
            canWrite
          })
        )
        if (verdict === "admit") {
          this.deliver(
            frame(DocRoomFrame.sync, (encoder) =>
              syncProtocol.writeSyncStep1(encoder, room.doc)
            )
          )
        }
        return
      }
      if (
        kind !== DocRoomFrame.sync ||
        this.phase === "waiting" ||
        this.phase === "stale"
      )
        return
      const syncKind = decoding.readVarUint(decoder)
      if (syncKind === syncProtocol.messageYjsSyncStep1) {
        this.deliver(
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
      if (this.phase !== "admitted" || !canWrite) return
      if (options.full === true) {
        this.deliver(controlFrame({ type: "doc-full" }))
        return
      }
      Y.applyUpdate(room.doc, decoding.readVarUint8Array(decoder), this)
    }

    close() {
      this.readyState = 3
    }
  }

  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    writable: true,
    value: FakeWebSocket
  })

  return {
    sockets,
    handoffs,
    restore: () => {
      Object.defineProperty(globalThis, "WebSocket", {
        configurable: true,
        writable: true,
        value: original
      })
    }
  }
}

const createClient = (
  initialRoom: DocRoomSnapshot | null,
  options: Readonly<{ canEdit?: boolean }> = {}
) => {
  const canEdit = options.canEdit ?? true
  const synced = initialRoom !== null
  const doc = createYDoc(initialRoom?.state)
  const editor = buildEditorFromExtensions(
    defineExtension({
      name: "@pp/test-client-room",
      namespace: "TestClientRoom",
      editable: synced && canEdit,
      onError: (error) => {
        throw error
      },
      $initialEditorState: null,
      dependencies: [
        DocNodesExtension,
        yCollab({
          doc,
          schemaVersion: DOC_SCHEMA_VERSION,
          synced,
          onStatus: () => {}
        })
      ]
    })
  )
  const { collab } = getExtensionDependencyFromEditor(
    editor,
    YCollabExtension
  ).output
  const statuses: Array<DocRoomStatus> = []
  const reloads: Array<string | null> = []
  const refused: Array<string> = []
  const disconnect = connectDocRoom({
    url: "wss://example.test/room",
    doc,
    collab,
    presence: { userId: "user-1" },
    initialGeneration: initialRoom?.generation ?? null,
    onStatus: (status) => {
      statuses.push(status)
      if (status.kind === "synced")
        editor.setEditable(status.canWrite && canEdit)
    },
    onReload: (unsent) => reloads.push(unsent),
    onFull: (unsent) => refused.push(unsent)
  })

  const read = () => editor.read(() => $convertToMarkdownString())

  return {
    doc,
    editor,
    collab,
    statuses,
    reloads,
    refused,
    read,
    dispose: () => {
      disconnect()
      editor.dispose()
      doc.destroy()
    }
  }
}

describe("connectDocRoom pre-connect editing", () => {
  const cleanups: Array<() => void> = []
  const track = <T extends Readonly<{ dispose: () => void }>>(resource: T) => {
    cleanups.push(() => resource.dispose())
    return resource
  }

  afterEach(() => {
    for (let next = cleanups.pop(); next !== undefined; next = cleanups.pop())
      next()
  })

  it("keeps typing made before the room connects without losing or duplicating content", () => {
    const room = track(createRoom("First paragraph.\n\nSecond paragraph."))
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(room.snapshot()))
    expect(client.editor.isEditable()).toBe(true)
    expect(client.read()).toBe("First paragraph.\n\nSecond paragraph.")

    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        if ($isParagraphNode(first))
          first.append($createTextNode(" Typed early."))
      },
      { discrete: true }
    )
    expect(client.read()).toBe(
      "First paragraph. Typed early.\n\nSecond paragraph."
    )

    fakeWs.sockets[0]?.open()

    expect(client.statuses.at(-1)?.kind).toBe("synced")
    expect(client.read()).toBe(
      "First paragraph. Typed early.\n\nSecond paragraph."
    )
    expect(room.read()).toBe(
      "First paragraph. Typed early.\n\nSecond paragraph."
    )
  })

  it("merges pre-connect edits with concurrent edits made in another paragraph", () => {
    const room = track(createRoom("First paragraph.\n\nSecond paragraph."))
    const snapshot = room.snapshot()
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        if ($isParagraphNode(first)) first.append($createTextNode(" Typed."))
      },
      { discrete: true }
    )

    room.editor.update(
      () => {
        const second = $getRoot().getLastChild()
        if ($isParagraphNode(second))
          second.append($createTextNode(" Collaborator."))
      },
      { discrete: true }
    )

    fakeWs.sockets[0]?.open()

    expect(client.read()).toBe(
      "First paragraph. Typed.\n\nSecond paragraph. Collaborator."
    )
    expect(room.read()).toBe(
      "First paragraph. Typed.\n\nSecond paragraph. Collaborator."
    )
  })

  it("merges pre-connect edits with concurrent edits in the same paragraph", () => {
    const room = track(createRoom("The quick fox jumps."))
    const snapshot = room.snapshot()
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        const text = $isParagraphNode(first) ? first.getFirstChild() : null
        if ($isTextNode(text)) text.spliceText(10, 0, "brown ")
      },
      { discrete: true }
    )

    room.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        const text = $isParagraphNode(first) ? first.getFirstChild() : null
        if ($isTextNode(text)) text.spliceText(19, 0, " over the dog")
      },
      { discrete: true }
    )

    fakeWs.sockets[0]?.open()

    expect(client.read()).toBe("The quick brown fox jumps over the dog.")
    expect(room.read()).toBe("The quick brown fox jumps over the dog.")
  })

  it("merges concurrent checklist toggles made before the room connects", () => {
    const room = track(createRoom("- [ ] Changesets\n- [ ] CI\n- [ ] Nightly"))
    const snapshot = room.snapshot()
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    client.editor.update(
      () => {
        const list = $getRoot().getFirstChild()
        if ($isListNode(list)) {
          const first = list.getFirstChild()
          if ($isListItemNode(first)) first.setChecked(true)
        }
      },
      { discrete: true }
    )

    room.editor.update(
      () => {
        const list = $getRoot().getFirstChild()
        if ($isListNode(list)) {
          const last = list.getLastChild()
          if ($isListItemNode(last)) last.setChecked(true)
        }
      },
      { discrete: true }
    )

    fakeWs.sockets[0]?.open()

    expect(client.read()).toBe("- [x] Changesets\n- [ ] CI\n- [x] Nightly")
    expect(room.read()).toBe("- [x] Changesets\n- [ ] CI\n- [x] Nightly")
  })

  it("writes nothing to the room when nobody typed before connect", () => {
    const room = track(createRoom("# Release checklist\n\n- [x] Done"))
    const snapshot = room.snapshot()
    let roomUpdates = 0
    room.doc.on("update", () => {
      roomUpdates++
    })
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    fakeWs.sockets[0]?.open()

    expect(client.statuses.at(-1)?.kind).toBe("synced")
    expect(roomUpdates).toBe(0)
    expect(client.read()).toBe("# Release checklist\n\n- [x] Done")
  })

  it("reloads to discard pre-connect edits when the server denies write access", () => {
    const room = track(createRoom("Read only doc."))
    const snapshot = room.snapshot()
    const fakeWs = installFakeWebSocket(room, { canWrite: false })
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        if ($isParagraphNode(first))
          first.append($createTextNode(" Attempted edit."))
      },
      { discrete: true }
    )

    fakeWs.sockets[0]?.open()

    expect(client.reloads).toEqual([null])
    expect(room.read()).toBe("Read only doc.")
  })

  it("bootstraps over the websocket when no room snapshot was fetched", () => {
    const room = track(createRoom("First open doc."))
    const fakeWs = installFakeWebSocket(room)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(null))
    expect(client.editor.isEditable()).toBe(false)

    fakeWs.sockets[0]?.open()

    expect(client.statuses.at(-1)?.kind).toBe("synced")
    expect(client.editor.isEditable()).toBe(true)
    expect(client.read()).toBe("First open doc.")
  })

  it("hands off pre-connect edits when the room changed incarnation before connect", () => {
    const oldRoom = track(createRoom("Original.", "incarnation-1"))
    const snapshot = oldRoom.snapshot()
    const newRoom = track(createRoom("Reset doc.", "incarnation-2"))
    const fakeWs = installFakeWebSocket(newRoom)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        if ($isParagraphNode(first))
          first.append($createTextNode(" Typed before reset."))
      },
      { discrete: true }
    )

    fakeWs.sockets[0]?.open()

    expect(fakeWs.handoffs).toHaveLength(1)
    expect(fakeWs.handoffs[0]?.text).toBe("Original. Typed before reset.")
    expect(client.reloads).toEqual(["Original. Typed before reset."])
    expect(newRoom.read()).toBe("Reset doc.")
  })

  it.each([
    { why: "the doc is full", full: true, typed: " One more line." },
    {
      why: "the edit is too big to send",
      full: false,
      typed: "a".repeat(16_800_000)
    }
  ])("hands back what someone wrote when $why", async ({ full, typed }) => {
    const room = track(createRoom("Original."))
    const snapshot = room.snapshot()
    const fakeWs = installFakeWebSocket(room, { full })
    cleanups.push(fakeWs.restore)
    const client = track(createClient(snapshot))
    if (!full) fakeWs.sockets[0]?.open()
    client.editor.update(
      () => {
        const first = $getRoot().getFirstChild()
        if ($isParagraphNode(first)) first.append($createTextNode(typed))
      },
      { discrete: true }
    )
    if (full) fakeWs.sockets[0]?.open()
    await Promise.resolve()

    expect(client.refused.map((text) => text === `Original.${typed}`)).toEqual([
      true
    ])
    expect(room.read()).toBe("Original.")
  })

  it("reloads without a handoff when the room changed incarnation and nobody typed", () => {
    const oldRoom = track(createRoom("Original.", "incarnation-1"))
    const snapshot = oldRoom.snapshot()
    const newRoom = track(createRoom("Reset doc.", "incarnation-2"))
    const fakeWs = installFakeWebSocket(newRoom)
    cleanups.push(fakeWs.restore)

    const client = track(createClient(snapshot))
    fakeWs.sockets[0]?.open()

    expect(fakeWs.handoffs).toEqual([])
    expect(client.reloads).toEqual([null])
  })
})
