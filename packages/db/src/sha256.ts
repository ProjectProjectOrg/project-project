// @effect-diagnostics-next-line nodeBuiltinImport:off
import { createHash } from "node:crypto"

export const sha256Hex = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex")

export const sha256Bytes = (data: string | Uint8Array) =>
  new Uint8Array(createHash("sha256").update(data).digest())
