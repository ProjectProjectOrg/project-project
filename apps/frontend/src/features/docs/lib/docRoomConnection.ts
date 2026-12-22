import {
  parseYGeneration,
  type YCollabBinding,
  type YGeneration
} from "@lexical/y"
import {
  DOC_ROOM_MESSAGE_MAX_BYTES,
  DocRoomClientControl,
  DocRoomFrame,
  DocRoomServerControl
} from "@pp/shared"
import * as awarenessProtocol from "@y/protocols/awareness"
import * as syncProtocol from "@y/protocols/sync"
import * as Y from "@y/y"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"

export type DocRoomStatus =
  | Readonly<{ kind: "connecting" }>
  | Readonly<{
      kind: "synced"
      canWrite: boolean
      awareness: awarenessProtocol.Awareness
    }>
  | Readonly<{ kind: "offline" }>
  | Readonly<{ kind: "refused" }>
  | Readonly<{ kind: "deleted" }>

const encodeControl = Schema.encodeSync(DocRoomClientControl)
const decodeControl = Schema.decodeUnknownOption(DocRoomServerControl)

const MAX_DELAY_MS = 30_000

const frame = (kind: number, write: (encoder: encoding.Encoder) => void) => {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kind)
  write(encoder)
  return new Uint8Array(encoding.toUint8Array(encoder))
}

export const connectDocRoom = (
  options: Readonly<{
    url: string
    doc: Y.Doc
    collab: YCollabBinding
    presence: Readonly<{ userId: string }>
    initialGeneration?: string | null
    onStatus: (status: DocRoomStatus) => void
    onReload: (unsent: string | null) => void
    onFull: (unsent: string) => void
  }>
) => {
  const { doc, collab } = options
  const awareness = new awarenessProtocol.Awareness(doc)
  awareness.setLocalState({ ...options.presence, cursor: null })
  let socket: WebSocket | null = null
  let generation: YGeneration | null = parseYGeneration(
    options.initialGeneration ?? null
  )
  let phase: "waiting" | "bootstrapping" | "admitted" = "waiting"
  let firstSync = generation === null
  let canWrite = false
  let hasLocalEdits = doc.store.clients.has(doc.clientID)
  let stopped = false
  let delay = 1000
  let retry: number | undefined

  const refuseEdits = () => {
    stop()
    // Yjs is still inside the edit that was too big, so read the text after.
    queueMicrotask(() => options.onFull(collab.freeze().text))
  }
  const send = (data: Uint8Array<ArrayBuffer>) => {
    if (data.byteLength > DOC_ROOM_MESSAGE_MAX_BYTES) {
      refuseEdits()
      return
    }
    if (socket?.readyState === WebSocket.OPEN) socket.send(data)
  }
  const sendControl = (message: typeof DocRoomClientControl.Type) =>
    send(
      frame(DocRoomFrame.control, (encoder) =>
        encoding.writeVarString(encoder, encodeControl(message))
      )
    )

  const handshake = () =>
    sendControl({
      type: "handshake",
      handshake: collab.handshake(firstSync ? null : generation)
    })
  const sendSyncStep1 = () =>
    send(
      frame(DocRoomFrame.sync, (encoder) =>
        syncProtocol.writeSyncStep1(encoder, doc)
      )
    )

  const stop = () => {
    stopped = true
    if (retry !== undefined) window.clearTimeout(retry)
    socket?.close()
    socket = null
  }

  let pendingHandoff: string | null = null
  const handoff = () => {
    const edits = collab.freeze()
    pendingHandoff = edits.text
    sendControl({ type: "handoff", text: edits.text, state: edits.state })
  }

  const receiveControl = (raw: string) => {
    const message = decodeControl(raw)
    if (Option.isNone(message)) return
    const control = message.value
    switch (control.type) {
      case "verdict":
        if (control.verdict === "bootstrap" && !firstSync) {
          stop()
          options.onReload(null)
        } else if (control.verdict === "bootstrap") {
          generation = parseYGeneration(control.generation)
          phase = "bootstrapping"
          sendSyncStep1()
        } else if (control.verdict === "admit") {
          if (!control.canWrite && hasLocalEdits) {
            stop()
            options.onReload(null)
            return
          }
          generation = parseYGeneration(control.generation)
          canWrite = control.canWrite
          phase = "admitted"
          sendSyncStep1()
          send(
            frame(DocRoomFrame.awareness, (encoder) =>
              encoding.writeVarUint8Array(
                encoder,
                awarenessProtocol.encodeAwarenessUpdate(awareness, [
                  doc.clientID
                ])
              )
            )
          )
          options.onStatus({
            kind: "synced",
            canWrite: control.canWrite,
            awareness
          })
        } else if (control.verdict === "stale") {
          if (hasLocalEdits && control.canWrite) handoff()
          else {
            stop()
            options.onReload(null)
          }
        } else {
          stop()
          options.onStatus({ kind: "refused" })
        }
        return
      case "handoff-stored":
        stop()
        options.onReload(pendingHandoff)
        return
      case "reload":
        stop()
        options.onReload(null)
        return
      case "doc-full":
        refuseEdits()
        return
      case "deleted":
        stop()
        options.onStatus({ kind: "deleted" })
        return
    }
  }

  const receiveSync = (decoder: decoding.Decoder) => {
    const kind = decoding.readVarUint(decoder)
    if (kind === syncProtocol.messageYjsSyncStep1) {
      if (phase !== "admitted" || !canWrite) return
      send(
        frame(DocRoomFrame.sync, (encoder) =>
          syncProtocol.writeSyncStep2(
            encoder,
            doc,
            decoding.readVarUint8Array(decoder)
          )
        )
      )
      return
    }
    Y.applyUpdate(doc, decoding.readVarUint8Array(decoder), socket)
    if (kind === syncProtocol.messageYjsSyncStep2 && firstSync) {
      firstSync = false
      collab.markSynced()
    }
    if (
      kind === syncProtocol.messageYjsSyncStep2 &&
      phase === "bootstrapping"
    ) {
      phase = "waiting"
      handshake()
    }
  }

  const receive = (event: MessageEvent<unknown>) => {
    if (!(event.data instanceof ArrayBuffer)) return
    const decoder = decoding.createDecoder(new Uint8Array(event.data))
    const kind = decoding.readVarUint(decoder)
    if (kind === DocRoomFrame.control)
      receiveControl(decoding.readVarString(decoder))
    else if (phase === "waiting") return
    else if (kind === DocRoomFrame.sync) receiveSync(decoder)
    else if (kind === DocRoomFrame.awareness && phase === "admitted")
      awarenessProtocol.applyAwarenessUpdate(
        awareness,
        decoding.readVarUint8Array(decoder),
        socket
      )
  }

  const open = () => {
    if (stopped) return
    options.onStatus({ kind: "connecting" })
    const next = new WebSocket(options.url)
    next.binaryType = "arraybuffer"
    socket = next
    next.addEventListener("open", () => {
      delay = 1000
      handshake()
    })
    next.addEventListener("message", receive)
    next.addEventListener("close", () => {
      if (socket !== next) return
      socket = null
      phase = "waiting"
      if (stopped) return
      options.onStatus({ kind: "offline" })
      retry = window.setTimeout(open, delay)
      delay = Math.min(delay * 2, MAX_DELAY_MS)
    })
  }

  const onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === socket) return
    hasLocalEdits = true
    if (phase !== "admitted" || !canWrite) return
    send(
      frame(DocRoomFrame.sync, (encoder) =>
        syncProtocol.writeUpdate(encoder, update)
      )
    )
  }
  const onAwarenessUpdate = (
    changes: Readonly<{
      added: number[]
      updated: number[]
      removed: number[]
    }>,
    origin: unknown
  ) => {
    if (phase !== "admitted" || origin === socket) return
    send(
      frame(DocRoomFrame.awareness, (encoder) =>
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, [
            ...changes.added,
            ...changes.updated,
            ...changes.removed
          ])
        )
      )
    )
  }
  doc.on("update", onDocUpdate)
  awareness.on("update", onAwarenessUpdate)
  open()

  return () => {
    doc.off("update", onDocUpdate)
    awareness.off("update", onAwarenessUpdate)
    stop()
    awareness.destroy()
  }
}
