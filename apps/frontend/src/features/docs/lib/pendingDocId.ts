import { DocId } from "@pp/shared"
import * as Schema from "effect/Schema"

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

const decodeDocId = Schema.decodeUnknownSync(DocId)

export const pendingDocId = () =>
  decodeDocId(
    Array.from(
      crypto.getRandomValues(new Uint8Array(8)),
      (byte) => ID_ALPHABET[byte % ID_ALPHABET.length]
    ).join("")
  )
