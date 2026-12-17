import { createDOMRange, createRectsFromDOMRange } from "@lexical/selection"
import type { YCollabBinding, YCursor } from "@lexical/y"
import { avatarColor } from "@pp/ui/lib/avatarColor"
import type { AvatarSubject } from "@pp/ui/member-avatar"
import type { Awareness } from "@y/protocols/awareness"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type { LexicalEditor } from "lexical"
import { useEffect, useEffectEvent, useRef, useState } from "react"

type Peer = Readonly<{
  clientId: number
  member: AvatarSubject
  color: string
  caret: DOMRect | null
  rects: ReadonlyArray<DOMRect>
}>

const PeerState = Schema.Struct({
  userId: Schema.String,
  cursor: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ anchor: Schema.Unknown, focus: Schema.Unknown })
    )
  )
})
const decodePeerState = Schema.decodeUnknownOption(PeerState)

const locate = (
  editor: LexicalEditor,
  collab: YCollabBinding,
  cursor: YCursor
) =>
  editor.read(() => {
    const points = collab.binding.$resolveCursor(cursor)
    if (points === null) return null
    const { anchor, focus } = points
    const range = createDOMRange(
      editor,
      anchor.getNode(),
      anchor.offset,
      focus.getNode(),
      focus.offset
    )
    const caret = createDOMRange(
      editor,
      focus.getNode(),
      focus.offset,
      focus.getNode(),
      focus.offset
    )
    return {
      rects:
        range === null || range.collapsed
          ? []
          : createRectsFromDOMRange(editor, range),
      caret: caret?.getBoundingClientRect() ?? null
    }
  })

// Other people's carets and selections in the text. Who's here goes up to
// the page through `onHere` (the title row shows them), once per person
// however many tabs they have open. Your own other tabs aren't "someone
// here", so they show nowhere.
export function DocPresence({
  editor,
  collab,
  awareness,
  userId,
  members,
  onHere
}: Readonly<{
  editor: LexicalEditor
  collab: YCollabBinding
  awareness: Awareness
  userId: string
  members: ReadonlyArray<AvatarSubject>
  onHere: (members: ReadonlyArray<AvatarSubject>) => void
}>) {
  const [peers, setPeers] = useState<ReadonlyArray<Peer>>([])
  const boxRef = useRef<HTMLDivElement>(null)
  const reportHere = useEffectEvent(onHere)

  useEffect(() => {
    let published = "null"
    let drawn = ""
    let here = ""
    const publishCursor = () => {
      const cursor = collab.getCursor()
      const next = JSON.stringify(cursor)
      if (next === published) return
      published = next
      awareness.setLocalStateField("cursor", cursor)
    }
    const draw = () => {
      const origin = boxRef.current?.getBoundingClientRect()
      if (origin === undefined) return
      const shift = (rect: DOMRect) =>
        new DOMRect(
          rect.x - origin.x,
          rect.y - origin.y,
          rect.width,
          rect.height
        )
      const next: Array<Peer> = []
      awareness.getStates().forEach((raw, clientId) => {
        if (clientId === awareness.clientID) return
        const state = decodePeerState(raw)
        if (Option.isNone(state)) return
        if (state.value.userId === userId) return
        const { cursor } = state.value
        const member = members.find((each) => each.id === state.value.userId)
        if (member === undefined) return
        const located =
          cursor === undefined || cursor === null
            ? null
            : locate(editor, collab, cursor)
        next.push({
          clientId,
          member,
          color: avatarColor(member.id)?.hex ?? "currentColor",
          caret: located?.caret == null ? null : shift(located.caret),
          rects: located?.rects.map(shift) ?? []
        })
      })
      const people = [
        ...new Map(next.map((peer) => [peer.member.id, peer.member])).values()
      ]
      const hereKey = people.map((member) => member.id).join()
      if (hereKey !== here) {
        here = hereKey
        reportHere(people)
      }
      // Each React commit walks the doc's text to save the selection, so skip unchanged peers.
      const key = JSON.stringify(next)
      if (key === drawn) return
      drawn = key
      setPeers(next)
    }
    awareness.on("change", draw)
    const stopUpdates = editor.registerUpdateListener(() => {
      publishCursor()
      draw()
    })
    draw()
    return () => {
      awareness.off("change", draw)
      stopUpdates()
      reportHere([])
    }
  }, [editor, collab, awareness, userId, members])

  return (
    <div ref={boxRef} className="pointer-events-none absolute inset-0">
      {peers.map((peer) => (
        <div key={peer.clientId}>
          {peer.rects.map((rect) => (
            <div
              key={`${rect.x}:${rect.y}`}
              className="absolute opacity-20"
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                background: peer.color
              }}
            />
          ))}
          {peer.caret === null ? null : (
            <div
              data-peer-caret={peer.member.id}
              className="absolute w-0.5"
              style={{
                left: peer.caret.x,
                top: peer.caret.y,
                height: peer.caret.height,
                background: peer.color
              }}
            >
              <span
                className="absolute bottom-full left-0 rounded px-1 text-caption-compact whitespace-nowrap text-white"
                style={{ background: peer.color }}
              >
                {peer.member.name}
              </span>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
